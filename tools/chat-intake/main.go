// Command chat-intake validates a downloaded excerpt and, after explicit
// confirmation, sends one CloudEvent to a project's pending inbox.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

const maxFile = 512 << 10
const usage = "usage: chat-intake -source CHAT_PROJECT -target DELIVERY_PROJECT [-confirm DIGEST] FILE"

var (
	chatProject     = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,47}$`)
	deliveryProject = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,31}$`)
	eventID         = regexp.MustCompile(`^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$`)
	credential      = regexp.MustCompile(`^[!-~]{32,}$`)
	badFile         = errors.New("expected a regular chat excerpt file up to 512 KiB")
	badEvent        = errors.New("invalid chat excerpt, source mismatch or text beyond the delivery intake limit")
	badReceipt      = errors.New("intake outcome unknown, verify the destination before retrying the same event")
)

type payload struct {
	Spec    string            `json:"specversion"`
	Type    string            `json:"type"`
	ID      string            `json:"id"`
	Source  string            `json:"source"`
	Content string            `json:"datacontenttype"`
	Data    map[string]string `json:"data"`
}
type preview struct {
	DryRun       bool   `json:"dryRun"`
	Origin       string `json:"deliveryOrigin"`
	Source       string `json:"sourceProject"`
	Target       string `json:"targetProject"`
	ID           string `json:"eventId"`
	Length       int    `json:"textUtf16"`
	Confirmation string `json:"confirmation"`
}

func validOrigin(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Hostname() == "" || raw != u.Scheme+"://"+u.Host || strings.HasSuffix(raw, ":") {
		return false
	}
	if port := u.Port(); port != "" {
		n, e := strconv.ParseUint(port, 10, 16)
		if e != nil || n == 0 {
			return false
		}
	}
	return u.Scheme == "https" || u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "localhost" || u.Hostname() == "::1")
}

func load(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxFile {
		return nil, badFile
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, badFile
	}
	defer file.Close()
	actual, err := file.Stat()
	if err != nil || !os.SameFile(info, actual) {
		return nil, badFile
	}
	data, err := io.ReadAll(io.LimitReader(file, maxFile+1))
	if err != nil || len(data) > maxFile {
		return nil, badFile
	}
	return data, nil
}

// Reject duplicate keys before decoding either external JSON document.
func validJSON(raw []byte) bool {
	if !utf8.Valid(raw) || len(raw) > maxFile {
		return false
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var read func(int) bool
	read = func(depth int) bool {
		if depth > 64 {
			return false
		}
		token, err := d.Token()
		if err != nil {
			return false
		}
		switch token {
		case json.Delim('{'):
			keys := map[string]bool{}
			for d.More() {
				key, err := d.Token()
				k, ok := key.(string)
				if err != nil || !ok || keys[k] {
					return false
				}
				keys[k] = true
				if !read(depth + 1) {
					return false
				}
			}
			token, err = d.Token()
			return err == nil && token == json.Delim('}')
		case json.Delim('['):
			for d.More() {
				if !read(depth + 1) {
					return false
				}
			}
			token, err = d.Token()
			return err == nil && token == json.Delim(']')
		}
		return true
	}
	if !read(1) {
		return false
	}
	if _, err := d.Token(); err != io.EOF {
		return false
	}
	return true
}

func convert(raw []byte, project string) (payload, int, error) {
	var obj map[string]json.RawMessage
	var e payload
	if !validJSON(raw) || json.Unmarshal(raw, &obj) != nil || len(obj) != 6 {
		return e, 0, badEvent
	}
	// Check exact spelling, including case, before decoding the typed envelope.
	for _, key := range []string{"specversion", "type", "id", "source", "datacontenttype", "data"} {
		if obj[key] == nil {
			return e, 0, badEvent
		}
	}
	if json.Unmarshal(raw, &e) != nil || e.Spec != "1.0" || e.Type != "io.vibeone.chat.excerpt.v1" ||
		e.Content != "application/json" || e.Source != "urn:vibeone:chat:"+project || !eventID.MatchString(e.ID) || len(e.Data) != 1 {
		return e, 0, badEvent
	}
	text := e.Data["text"]
	if strings.TrimFunc(text, func(r rune) bool { return r == '\ufeff' || r != 0x85 && unicode.IsSpace(r) }) == "" || strings.ContainsRune(text, 0) {
		return e, 0, badEvent
	}
	n := 0
	for _, r := range text {
		n += utf16.RuneLen(r)
	}
	if n > 24000 {
		return e, 0, badEvent
	}
	e.Type = "io.vibeone.intake.requested"
	e.Data["author"] = "VibeOne Chat"
	return e, n, nil
}

func digest(parts ...string) string {
	data, _ := json.Marshal(parts)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

type receipt struct {
	ID        string `json:"id"`
	Duplicate bool   `json:"duplicate"`
}

func submit(ctx context.Context, plan preview, event payload, key string) (receipt, error) {
	var ack receipt
	if len(key) > 4096 || !credential.MatchString(key) {
		return ack, errors.New("set CHAT_INTAKE_KEY to the destination's dedicated intake credential")
	}
	raw, err := json.Marshal(event)
	if err != nil || len(raw) > maxFile {
		return ack, badEvent
	}
	endpoint := plan.Origin + "/api/hooks/" + plan.Target + "/intake"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return ack, errors.New("invalid delivery endpoint")
	}
	req.Header.Set("Content-Type", "application/cloudevents+json")
	req.Header.Set("Authorization", "Bearer "+key)
	req.GetBody = nil
	client := http.Client{Timeout: 20 * time.Second, Transport: &http.Transport{
		DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 32 << 10, TLSHandshakeTimeout: 6 * time.Second,
	}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return ack, badReceipt
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return ack, fmt.Errorf("delivery intake returned HTTP %d", resp.StatusCode)
	}
	mt, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || mt != "application/json" {
		return ack, badReceipt
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	var fields map[string]json.RawMessage
	if err != nil || len(body) > 4096 || !validJSON(body) || json.Unmarshal(body, &fields) != nil || len(fields) != 2 ||
		fields["id"] == nil || string(fields["duplicate"]) != "true" && string(fields["duplicate"]) != "false" || json.Unmarshal(body, &ack) != nil {
		return ack, badReceipt
	}
	// Same identity as the intake API. These components are restricted to ASCII identifiers.
	external, _ := json.Marshal([]string{event.Source, event.ID})
	if ack.ID != digest(plan.Target, "cloudevents", string(external)) {
		return ack, badReceipt
	}
	return ack, nil
}

func run(ctx context.Context, args []string, getenv func(string) string, out io.Writer) error {
	flags := flag.NewFlagSet("chat-intake", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	plan := preview{Origin: getenv("CHAT_INTAKE_ORIGIN"), DryRun: true}
	flags.StringVar(&plan.Source, "source", "", "source project")
	flags.StringVar(&plan.Target, "target", "", "destination project")
	confirm := flags.String("confirm", "", "confirmation digest")
	if flags.Parse(args) != nil || flags.NArg() != 1 || !chatProject.MatchString(plan.Source) || !deliveryProject.MatchString(plan.Target) {
		return errors.New(usage)
	}
	if !validOrigin(plan.Origin) {
		return errors.New("set CHAT_INTAKE_ORIGIN to the approved HTTPS origin or a local HTTP origin")
	}
	raw, err := load(flags.Arg(0))
	if err != nil {
		return err
	}
	e, n, err := convert(raw, plan.Source)
	if err != nil {
		return err
	}
	plan.ID, plan.Length = e.ID, n
	plan.Confirmation = digest("chat-intake/v1", plan.Origin, plan.Source, plan.Target, string(raw))
	if *confirm == "" {
		return json.NewEncoder(out).Encode(plan)
	}
	if *confirm != plan.Confirmation {
		return errors.New("confirmation does not match the file or destination, review again")
	}
	ack, err := submit(ctx, plan, e, getenv("CHAT_INTAKE_KEY"))
	if err != nil {
		return err
	}
	return json.NewEncoder(out).Encode(ack)
}

func main() {
	if err := run(context.Background(), os.Args[1:], os.Getenv, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
