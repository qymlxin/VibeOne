//! Optional recognition of the direct App 0.1 form used by the sample Apps.
//! This is a source check, not a sandbox or a substitute for code review.
use super::*;
use std::{
    collections::HashSet,
    ops::ControlFlow,
    time::{Duration, Instant},
};
use tree_sitter::{Node, ParseOptions, Parser};

const PARSE: &str = "Unsupported or malformed standalone JavaScript module.";
const LIMIT: &str = "Module exceeds the static inspection budget.";
const REGISTER: &str =
    "Register each declared command and panel ID once as a direct literal in activate.";

fn field<'a>(node: Node<'a>, name: &str) -> Result<Node<'a>> {
    node.child_by_field_name(name).ok_or(PARSE)
}

fn text<'a>(node: Node<'_>, source: &'a str) -> Result<&'a str> {
    source.get(node.byte_range()).ok_or(PARSE)
}

fn literal<'a>(node: Node<'_>, source: &'a str) -> Result<&'a str> {
    if node.kind() != "string" {
        return Err(PARSE);
    }
    let raw = text(node, source)?;
    raw.get(1..raw.len().saturating_sub(1)).ok_or(PARSE)
}

fn activation<'a>(root: Node<'a>, source: &str) -> Result<Node<'a>> {
    let mut walker = root.walk();
    let mut exports = root
        .named_children(&mut walker)
        .filter(|n| n.kind() == "export_statement");
    let export = exports.next().ok_or(ENTRY)?;
    if exports.next().is_some()
        || !export
            .children(&mut export.walk())
            .any(|child| child.kind() == "default")
    {
        return Err(ENTRY);
    }
    let obj = field(export, "value")?;
    if obj.kind() != "object" {
        return Err(ENTRY);
    }
    let mut version = false;
    let mut activate = None;
    for m in obj
        .named_children(&mut obj.walk())
        .filter(|n| !n.is_extra())
    {
        match m.kind() {
            "pair"
                if !version
                    && text(field(m, "key")?, source)? == "apiVersion"
                    && literal(field(m, "value")?, source)? == "0.1" =>
            {
                version = true
            }
            "method_definition"
                if activate.is_none()
                    && text(field(m, "name")?, source)? == "activate"
                    && !m
                        .children(&mut m.walk())
                        .any(|c| matches!(c.kind(), "*" | "get" | "set")) =>
            {
                activate = Some(field(m, "body")?)
            }
            _ => return Err(ENTRY),
        }
    }
    activate.filter(|_| version).ok_or(ENTRY)
}

struct Registration<'a> {
    commands: HashSet<&'a str>,
    panels: HashSet<&'a str>,
}

impl Registration<'_> {
    fn call(&mut self, node: Node<'_>, body: Node<'_>, source: &str) -> Result<()> {
        let function = field(node, "function")?;
        if function.kind() != "member_expression"
            || text(field(function, "property")?, source)? != "register"
        {
            return Ok(());
        }
        if node.start_byte() < body.start_byte() || node.end_byte() > body.end_byte() {
            return Err(REGISTER);
        }
        let pending = match text(field(function, "object")?, source)? {
            "commands" => &mut self.commands,
            "panels" => &mut self.panels,
            _ => return Err(REGISTER),
        };
        let args = field(node, "arguments")?;
        let mut cursor = args.walk();
        let mut items = args.named_children(&mut cursor).filter(|n| !n.is_extra());
        let id = literal(items.next().ok_or(REGISTER)?, source)?;
        let callback = items.next().ok_or(REGISTER)?;
        if items.next().is_some()
            || !matches!(
                callback.kind(),
                "arrow_function" | "function_expression" | "identifier"
            )
            || !pending.remove(id)
        {
            return Err(REGISTER);
        }
        Ok(())
    }
}

pub(super) fn validate(source: &str, manifest: &Manifest) -> Result<()> {
    let until = Instant::now() + Duration::from_secs(2);
    let mut stop = |_: &tree_sitter::ParseState| {
        if Instant::now() >= until {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    };
    let mut parser = Parser::new();
    parser
        .set_language(&tree_sitter_javascript::LANGUAGE.into())
        .map_err(|_| PARSE)?;
    let tree = parser
        .parse_with_options(
            &mut |offset, _| source.as_bytes().get(offset..).unwrap_or_default(),
            None,
            Some(ParseOptions::new().progress_callback(&mut stop)),
        )
        .ok_or(LIMIT)?;
    let root = tree.root_node();
    if root.has_error() {
        return Err(PARSE);
    }
    if root.descendant_count() > 100_000 {
        return Err(LIMIT);
    }
    let body = activation(root, source)?;
    let mut pending = Registration {
        commands: manifest
            .commands
            .iter()
            .map(|item| item.id.as_str())
            .collect(),
        panels: manifest
            .panels
            .iter()
            .map(|item| item.id.as_str())
            .collect(),
    };
    // Iterative traversal keeps a deep, untrusted tree off the Rust stack.
    let mut cursor = root.walk();
    loop {
        if cursor.depth() > 128 || Instant::now() >= until {
            return Err(LIMIT);
        }
        let node = cursor.node();
        match node.kind() {
            "import" | "import_statement" | "meta_property" | "hash_bang_line" => {
                return Err(PARSE);
            }
            kind if kind.starts_with("jsx_") => return Err(PARSE),
            "identifier"
                if matches!(
                    text(node, source)?,
                    "require" | "eval" | "Function" | "module" | "exports"
                ) =>
            {
                return Err(PARSE);
            }
            "call_expression" => pending.call(node, body, source)?,
            _ => (),
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return if pending.commands.is_empty() && pending.panels.is_empty() {
                    Ok(())
                } else {
                    Err(REGISTER)
                };
            }
        }
    }
}
