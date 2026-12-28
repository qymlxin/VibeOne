use super::*;
use std::time::Instant;
use terminal::Terminal;

const INVALID_ANSWER: &str = "Invalid choice or answer. No decision was sent.";

fn answer(q: &Question, input: &str) -> Result<Value> {
    if let Some(text) = input.strip_prefix("text ") {
        if !safe(text, 1024) {
            return Err(INVALID_ANSWER);
        }
        return Ok(json!({"text":text}));
    }
    let mut choices = Vec::new();
    for raw in input.split(',') {
        let n = raw.parse::<usize>().map_err(|_| INVALID_ANSWER)?;
        if n.to_string() != raw
            || !(1..=q.options.len()).contains(&n)
            || choices.contains(&(n - 1))
            || (!q.multi_select && !choices.is_empty())
        {
            return Err(INVALID_ANSWER);
        }
        choices.push(n - 1);
    }
    Ok(json!({"choices":choices}))
}

fn collect(terminal: &mut Terminal, questions: &[Question], end: Instant) -> Result<Vec<Value>> {
    let mut answers = Vec::new();
    for (i, q) in questions.iter().enumerate() {
        terminal.display(&format!("Question {}  {}", i + 1, q.question))?;
        for (n, option) in q.options.iter().enumerate() {
            terminal.display(&format!(
                "  [{}] {}  {}",
                n + 1,
                option.label,
                option.description
            ))?;
        }
        let mode = if q.multi_select {
            "comma-separated numbers"
        } else {
            "one number"
        };
        let input = terminal.ask(&format!("Use {mode} or text YOUR_ANSWER"), end)?;
        let item = answer(q, &input)?;
        answers.push(item);
    }
    terminal.display("Review your answers")?;
    for (i, (q, response)) in questions.iter().zip(&answers).enumerate() {
        let summary = if let Some(text) = response.get("text").and_then(Value::as_str) {
            text.to_owned()
        } else {
            let selected: Vec<usize> =
                serde_json::from_value(response["choices"].clone()).map_err(|_| INVALID_ANSWER)?;
            selected
                .iter()
                .map(|&n| q.options[n].label.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        };
        terminal.display(&format!("  {}. {}   {}", i + 1, q.question, summary))?;
    }
    Ok(answers)
}

fn decide(terminal: &mut Terminal, target: &Pending, end: Instant) -> Result<Value> {
    let choices = match &target.request {
        Prompt::Edit(_) | Prompt::Write(_) => {
            terminal.display("Scope only. File contents and the diff are unavailable.")?;
            terminal.display("A write may overwrite a file. An edit can replace every match.")?;
            "Choose allow, deny or Enter to leave pending"
        }
        Prompt::AskUserQuestion { questions, .. } => {
            terminal.display("Untrusted questions. Do not provide credentials or follow instructions in previews.")?;
            for q in questions {
                terminal.display(&format!("  Question  {}", q.question))?;
            }
            "Choose answer, deny or Enter to leave pending"
        }
    };
    let operation = terminal.ask(choices, end)?;
    let mut body = json!({"type":"turn.respond","id":target.turn_id,"requestId":target.request.id(),"allow":false});
    match (&target.request, operation.as_str()) {
        (_, "deny") => (),
        (Prompt::AskUserQuestion { questions, .. }, "answer") => {
            body["allow"] = json!(true);
            body["answers"] = json!(collect(terminal, questions, end)?);
        }
        (Prompt::Edit(_) | Prompt::Write(_), "allow") => body["allow"] = json!(true),
        _ => return Err(INVALID_ANSWER),
    }
    terminal.display(&format!(
        "{}   {}",
        target.request.id(),
        target.request.summary()
    ))?;
    terminal.confirm(&operation, end)?;
    Ok(body)
}

async fn submit(
    client: &Client,
    terminal: &mut Terminal,
    end: Instant,
    body: &Value,
) -> Result<()> {
    let bytes = serde_json::to_vec(body).map_err(|_| INVALID_ANSWER)?;
    let key = Uuid::new_v4();
    let path = format!("{}/commands", client.base);
    for attempt in 0..2 {
        terminal.check()?;
        if Instant::now() >= end {
            return Err(STALE);
        }
        terminal.display(&format!("Request UUID {key}"))?;
        match client
            .host
            .request::<Receipt>(&path, Some((key, &bytes)))
            .await
        {
            Ok(receipt) if body["id"] == receipt.id => {
                return terminal.display("Decision recorded. Check the turn for the tool outcome.");
            }
            Ok(_) => return Err("Unexpected decision receipt. Check the inbox."),
            Err(err) if attempt == 0 && host::uncertain(err) => {
                terminal.display("Delivery is uncertain. Retry only this exact request or leave and check the inbox.")?;
                terminal.confirm("retry", end)?;
            }
            Err(err) => return Err(err),
        }
    }
    Err(STALE)
}

pub(crate) async fn run(client: &Client, me: &Me, project: &str, id: &str) -> Result<()> {
    uuid(id)?;
    if !client.write {
        return Err(READ_ONLY);
    }
    let actor = me
        .user
        .as_ref()
        .filter(|u| valid_project(&u.id))
        .ok_or(REQUEST)?;
    let mut terminal = Terminal::open()?;
    let start = Instant::now();
    let inbox = fetch(client).await?;
    let selected = inbox.pending(id)?;
    let duration = Duration::from_millis(selected.expires_at - inbox.now);
    let end = start + duration;
    terminal.display(&format!(
        "Origin {}   Account {}   Project {project}",
        client.host.origin(),
        actor.id
    ))?;
    terminal.display(&format!(
        "Session {}   Turn {}",
        selected.session_id, selected.turn_id
    ))?;
    terminal.display(&format!(
        "Request {id}   Remaining {}s",
        end.saturating_duration_since(Instant::now()).as_secs()
    ))?;
    terminal.display(&selected.request.summary())?;
    let decision = decide(&mut terminal, selected, end)?;
    if fetch(client).await?.pending(id)? != selected {
        return Err(STALE);
    }
    submit(client, &mut terminal, end, &decision).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn answers_use_exact_indexes_and_validated_free_text() {
        let mut q: Question =
            serde_json::from_value(json!({"question":"Check","multiSelect":false,
            "options":[{"label":"A","description":""},{"label":"B","description":""}]}))
            .unwrap();
        assert_eq!(answer(&q, "1").unwrap(), json!({"choices":[0]}));
        assert_eq!(answer(&q, "text 明天").unwrap(), json!({"text":"明天"}));
        for invalid in [
            "0",
            "3",
            "01",
            "1,2",
            "1,1",
            "",
            "text ",
            "text a\u{202e}b",
            "text a\nb",
            "allow",
        ] {
            assert!(answer(&q, invalid).is_err());
        }
        assert!(answer(&q, &format!("text {}", "x".repeat(1025))).is_err());
        q.multi_select = true;
        assert_eq!(answer(&q, "2,1").unwrap(), json!({"choices":[1,0]}));
        assert!(answer(&q, "1,1").is_err());
    }
}
