//! Binary payload frames on the stdin/stdout RPC pipes.
//!
//! The RPC stays one JSON object per line. A message may be preceded by a
//! header line that announces raw payloads:
//!
//! ```text
//! #B <len0> <len1> ...\n
//! <len0 bytes><len1 bytes>...
//! {"id":7,"method":"submit_batch","params":{... "initial_b64":{"$blob":0} ...}}\n
//! ```
//!
//! The JSON names each payload by its index, `{"$blob": n}`, where a base64
//! string would otherwise be. Large float arrays and pixel data then cross the
//! pipe as bytes instead of as JSON numbers or base64 inside a JSON string,
//! which is what the Electron main thread spent its time serialising and
//! parsing. Everything else (ordering, ids, timeouts, errors) is unchanged:
//! it is the same pipe and the same messages.
//!
//! Inbound, a payload stays a reference: the request carries the payloads
//! as [`Attachments`] and a handler that takes bulk data reads them as raw
//! bytes through [`payload_at`], which also still accepts the old base64
//! string. Only commands whose handlers read them that way, synchronously,
//! keep their references ([`DIRECT_METHODS`], [`DIRECT_COMMANDS`]); the
//! reader turns every other reference back into the base64 string it used to
//! be, so a handler not converted yet, or a command kept for a later frame,
//! still finds its data.
//!
//! Outbound, there are two modes. With `GA_CORE_IPC_FRAMES=1` alone (an older
//! broker) the writer lifts large base64 values (frame snapshot pixels, JPEG
//! previews) out of a response line as base64 text, as before. When the
//! broker also sets `GA_CORE_IPC_FRAMES_RAW=1`, snapshot builders put the raw
//! bytes in the reply ([`outbound_bytes`] inside [`capture_outbound`]), so
//! the pixels are never base64-encoded and the line is never scanned; the
//! hello then says `"ipc_frames":2`.
//!
//! Outbound frames are written only when the broker asked for them with
//! `GA_CORE_IPC_FRAMES=1`; the core then says so first with a hello line
//! (`{"id":0,"ipc_frames":1}`, or `2` for raw replies), which tells the broker
//! it may send frames too. Inbound frames are accepted either way.

use base64::Engine as _;
use serde_json::Value;
use std::cell::RefCell;
use std::io::{self, BufRead, Read, Write};
use std::ops::Deref;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

pub(crate) const FRAMES_ENV: &str = "GA_CORE_IPC_FRAMES";
pub(crate) const FRAMES_RAW_ENV: &str = "GA_CORE_IPC_FRAMES_RAW";
pub(crate) const FRAME_HEADER: &[u8] = b"#B ";
/// Most payloads one message may carry.
const MAX_BLOBS: usize = 4096;
/// Outbound: only lines at least this long are searched for base64 values,
/// and only values at least this long are lifted out.
const OUTBOUND_LINE_MIN: usize = 64 * 1024;
const OUTBOUND_VALUE_MIN: usize = 16 * 1024;

static FRAMES_OUT: AtomicBool = AtomicBool::new(false);
static FRAMES_RAW_OUT: AtomicBool = AtomicBool::new(false);

/// Reads `GA_CORE_IPC_FRAMES` (and `GA_CORE_IPC_FRAMES_RAW`); returns the
/// hello line to send first when the broker asked for frames.
pub(crate) fn init_from_env() -> Option<String> {
    let flag = |name: &str| std::env::var(name).map(|value| value.trim() == "1").unwrap_or(false);
    let enabled = flag(FRAMES_ENV);
    let raw = enabled && flag(FRAMES_RAW_ENV);
    set_outbound_mode(enabled, raw);
    enabled.then(|| format!(r#"{{"id":0,"ipc_frames":{}}}"#, if raw { 2 } else { 1 }))
}

fn set_outbound_mode(frames: bool, raw: bool) {
    FRAMES_RAW_OUT.store(frames && raw, Ordering::Release);
    FRAMES_OUT.store(frames, Ordering::Release);
}

/// The payloads one request carried, shared so a handler can hold them
/// without copying.
pub(crate) type Attachments = Arc<Vec<Vec<u8>>>;

/// Top-level methods whose handlers read their payloads with [`payload_at`]
/// while the request is being handled. A method is added here only once its
/// handler reads payloads that way; any other keeps getting base64 strings.
pub(crate) const DIRECT_METHODS: &[&str] = &["set_projection_sim_meshes", "update_data_texture"];

/// Batch command types (`submit_batch`, `submit_commands`) whose handlers do.
pub(crate) const DIRECT_COMMANDS: &[&str] = &[
    "update_native_graph_buffer",
    "upload_forge_model",
    "upload_source_frame",
    "upload_native_point_cloud",
    "set_audio_spectrum",
    "update_data_texture",
];

/// Bytes a handler read from a request: an attached payload, shared, or a
/// legacy base64 string, decoded.
pub(crate) enum Payload {
    Attached(Attachments, usize),
    Decoded(Vec<u8>),
}

impl Deref for Payload {
    type Target = [u8];
    fn deref(&self) -> &[u8] {
        match self {
            Payload::Attached(all, index) => &all[*index],
            Payload::Decoded(bytes) => bytes,
        }
    }
}

impl Payload {
    /// The bytes as an owned vector (a copy for an attached payload that is
    /// still shared, never a base64 decode).
    pub(crate) fn into_vec(self) -> Vec<u8> {
        match self {
            Payload::Decoded(bytes) => bytes,
            Payload::Attached(all, index) => match Arc::try_unwrap(all) {
                Ok(mut all) => std::mem::take(&mut all[index]),
                Err(all) => all[index].clone(),
            },
        }
    }
}

thread_local! {
    /// Payloads of the requests being handled on this thread, innermost last.
    static INBOUND: RefCell<Vec<Attachments>> = const { RefCell::new(Vec::new()) };
    /// Outbound collections open on this thread, innermost last.
    static OUTBOUND: RefCell<Vec<Vec<Vec<u8>>>> = const { RefCell::new(Vec::new()) };
}

/// While alive, [`payload_at`] on this thread resolves `{"$blob": n}` against
/// these payloads.
pub(crate) struct AttachmentScope(());

impl AttachmentScope {
    pub(crate) fn enter(attachments: &Attachments) -> Option<Self> {
        if attachments.is_empty() {
            return None;
        }
        INBOUND.with(|stack| stack.borrow_mut().push(Arc::clone(attachments)));
        Some(AttachmentScope(()))
    }
}

impl Drop for AttachmentScope {
    fn drop(&mut self) {
        INBOUND.with(|stack| {
            stack.borrow_mut().pop();
        });
    }
}

/// The bytes of `value`: a payload reference, or a base64 string as older
/// brokers (and JSON-only transport) send it. None when it is neither.
pub(crate) fn payload_of(value: &Value) -> Option<Result<Payload, String>> {
    if let Some(index) = blob_index(value) {
        let resolved = index.and_then(|index| {
            INBOUND.with(|stack| {
                let stack = stack.borrow();
                let all = stack.last()?;
                (index < all.len()).then(|| Payload::Attached(Arc::clone(all), index))
            })
        });
        return Some(resolved.ok_or_else(|| "message names a payload it did not carry".to_string()));
    }
    let text = value.as_str()?;
    Some(
        base64::engine::general_purpose::STANDARD
            .decode(text.trim().as_bytes())
            .map(Payload::Decoded)
            .map_err(|err| format!("not base64: {err}")),
    )
}

/// The bytes at `value[key]` (see [`payload_of`]).
pub(crate) fn payload_at(value: &Value, key: &str) -> Option<Result<Payload, String>> {
    payload_of(value.get(key)?)
}

/// Readies a request's payloads for its handlers: checks that every
/// reference names a payload, leaves references where a direct handler will
/// read them, and turns the rest back into base64 strings. Returns the
/// payloads to attach to the request.
pub(crate) fn prepare_inbound(method: &str, params: &mut Value, blobs: Vec<Vec<u8>>) -> Result<Attachments, String> {
    if blobs.is_empty() {
        return Ok(Attachments::default());
    }
    check_refs(params, blobs.len(), 0)?;
    if DIRECT_METHODS.contains(&method) {
        return Ok(Arc::new(blobs));
    }
    let Some(Value::Array(slot)) = batch_commands_mut(method, params) else {
        splice(params, &blobs, 0)?;
        return Ok(Arc::new(blobs));
    };
    // Commands out, so restoring the rest of `params` cannot reach them.
    let mut commands = std::mem::take(slot);
    for command in commands.iter_mut() {
        let kind = command.get("type").and_then(Value::as_str).unwrap_or_default();
        if !DIRECT_COMMANDS.contains(&kind) {
            splice(command, &blobs, 0)?;
        }
    }
    splice(params, &blobs, 0)?;
    if let Some(Value::Array(slot)) = batch_commands_mut(method, params) {
        *slot = commands;
    }
    Ok(Arc::new(blobs))
}

/// Where `apply_batch` and `submit_commands` find a batch's commands.
fn batch_commands_mut<'a>(method: &str, params: &'a mut Value) -> Option<&'a mut Value> {
    match method {
        "submit_batch" if params.pointer("/batch/commands").is_some() => params.pointer_mut("/batch/commands"),
        "submit_batch" => params.get_mut("commands"),
        "submit_commands" if params.get("commands").is_some() => params.get_mut("commands"),
        "submit_commands" => Some(params),
        _ => None,
    }
}

/// Errors when a reference names a payload past `count`.
fn check_refs(value: &Value, count: usize, depth: usize) -> Result<(), String> {
    if depth > 64 {
        return Ok(());
    }
    if let Some(index) = blob_index(value) {
        return match index {
            Some(index) if index < count => Ok(()),
            _ => Err("message names a payload it did not carry".to_string()),
        };
    }
    match value {
        Value::Object(map) => map.values().try_for_each(|child| check_refs(child, count, depth + 1)),
        Value::Array(items) if !items.first().is_some_and(Value::is_number) => {
            items.iter().try_for_each(|child| check_refs(child, count, depth + 1))
        }
        _ => Ok(()),
    }
}

/// While alive, [`outbound_bytes`] on this thread collects into it; nested
/// collections each get their own payloads.
pub(crate) struct OutboundCollection(());

impl OutboundCollection {
    pub(crate) fn start() -> Self {
        OUTBOUND.with(|stack| stack.borrow_mut().push(Vec::new()));
        OutboundCollection(())
    }

    /// The payloads collected, in reference order.
    pub(crate) fn finish(self) -> Vec<Vec<u8>> {
        OUTBOUND.with(|stack| stack.borrow_mut().last_mut().map(std::mem::take)).unwrap_or_default()
    }
}

impl Drop for OutboundCollection {
    fn drop(&mut self) {
        OUTBOUND.with(|stack| {
            stack.borrow_mut().pop();
        });
    }
}

/// Runs `build` collecting the payloads [`outbound_bytes`] puts in what it
/// builds; returns them with its result, in reference order.
pub(crate) fn capture_outbound<T>(build: impl FnOnce() -> T) -> (T, Vec<Vec<u8>>) {
    let collection = OutboundCollection::start();
    let result = build();
    (result, collection.finish())
}

/// Bytes for a reply field. Inside [`capture_outbound`] with raw replies on,
/// a `{"$blob": n}` reference to the bytes, which then cross the pipe as they
/// are; otherwise the base64 string replies have always carried.
pub(crate) fn outbound_bytes(bytes: Vec<u8>) -> Value {
    if FRAMES_RAW_OUT.load(Ordering::Acquire) {
        let mut bytes = Some(bytes);
        let placed = OUTBOUND.with(|stack| {
            let mut stack = stack.borrow_mut();
            let blobs = stack.last_mut()?;
            blobs.push(bytes.take()?);
            Some(blobs.len() - 1)
        });
        match (placed, bytes) {
            (Some(index), _) => return serde_json::json!({ "$blob": index }),
            (None, Some(back)) => return Value::String(base64::engine::general_purpose::STANDARD.encode(back)),
            (None, None) => return Value::Null,
        }
    }
    Value::String(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// One message read from the input: its JSON line and the payloads it names.
pub(crate) struct InboundMessage {
    pub line: Vec<u8>,
    pub blobs: Vec<Vec<u8>>,
}

impl InboundMessage {
    pub(crate) fn byte_len(&self) -> u64 {
        self.line.len() as u64 + self.blobs.iter().map(|blob| blob.len() as u64).sum::<u64>()
    }
}

pub(crate) enum ReadOutcome {
    Message(InboundMessage),
    /// End of input or a read error: the owner is gone.
    Closed,
    /// Over the size limit or a malformed header; the stream cannot be
    /// trusted past this point.
    Fatal(String),
}

/// Reads the next message (an optional frame header and its payloads, then
/// one JSON line), no more than `max_bytes` in all.
pub(crate) fn read_message<R: BufRead>(input: &mut R, max_bytes: u64) -> ReadOutcome {
    let mut line = Vec::new();
    match input.by_ref().take(max_bytes + 1).read_until(b'\n', &mut line) {
        Ok(n) if n > 0 => {}
        _ => return ReadOutcome::Closed,
    }
    if line.len() as u64 > max_bytes {
        return ReadOutcome::Fatal(format!("RPC exceeds {} MiB limit", max_bytes / (1024 * 1024)));
    }
    if !line.starts_with(FRAME_HEADER) {
        return ReadOutcome::Message(InboundMessage { line, blobs: Vec::new() });
    }
    let lengths = match parse_header(&line) {
        Ok(lengths) => lengths,
        Err(err) => return ReadOutcome::Fatal(err),
    };
    let total: u64 = lengths.iter().sum();
    if total > max_bytes {
        return ReadOutcome::Fatal(format!("RPC payloads exceed {} MiB limit", max_bytes / (1024 * 1024)));
    }
    let mut blobs = Vec::with_capacity(lengths.len());
    for length in lengths {
        let mut blob = vec![0u8; length as usize];
        if input.read_exact(&mut blob).is_err() {
            return ReadOutcome::Closed;
        }
        blobs.push(blob);
    }
    let mut json = Vec::new();
    match input.by_ref().take(max_bytes - total + 1).read_until(b'\n', &mut json) {
        Ok(n) if n > 0 => {}
        _ => return ReadOutcome::Closed,
    }
    if json.len() as u64 + total > max_bytes {
        return ReadOutcome::Fatal(format!("RPC exceeds {} MiB limit", max_bytes / (1024 * 1024)));
    }
    if json.starts_with(FRAME_HEADER) {
        return ReadOutcome::Fatal("frame header without a message".to_string());
    }
    ReadOutcome::Message(InboundMessage { line: json, blobs })
}

fn parse_header(line: &[u8]) -> Result<Vec<u64>, String> {
    let text = std::str::from_utf8(&line[FRAME_HEADER.len()..])
        .map_err(|_| "frame header is not text".to_string())?;
    let mut lengths = Vec::new();
    for part in text.split_ascii_whitespace() {
        if lengths.len() >= MAX_BLOBS {
            return Err("frame header names too many payloads".to_string());
        }
        lengths.push(part.parse::<u64>().map_err(|_| format!("bad frame payload length `{part}`"))?);
    }
    if lengths.is_empty() {
        return Err("frame header names no payloads".to_string());
    }
    Ok(lengths)
}

fn blob_index(value: &Value) -> Option<Option<usize>> {
    let object = value.as_object()?;
    if object.len() != 1 {
        return None;
    }
    let index = object.get("$blob")?;
    Some(index.as_u64().map(|n| n as usize))
}

/// Replaces each `{"$blob": n}` in `value` with payload `n` as a base64
/// string, the form older handlers read.
fn splice(value: &mut Value, blobs: &[Vec<u8>], depth: usize) -> Result<(), String> {
    if depth > 64 {
        return Ok(());
    }
    if let Some(index) = blob_index(value) {
        let blob = index
            .and_then(|n| blobs.get(n))
            .ok_or_else(|| "message names a payload it did not carry".to_string())?;
        *value = Value::String(base64::engine::general_purpose::STANDARD.encode(blob));
        return Ok(());
    }
    match value {
        Value::Object(map) => {
            for child in map.values_mut() {
                splice(child, blobs, depth + 1)?;
            }
        }
        Value::Array(items) => {
            // Plain number arrays hold no references; skip them cheaply.
            if items.first().is_some_and(Value::is_number) {
                return Ok(());
            }
            for child in items.iter_mut() {
                splice(child, blobs, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// One reply for the output pipe: its JSON line and the raw payloads the
/// line refers to (only in raw mode, see [`outbound_bytes`]).
#[derive(Debug, Default)]
pub(crate) struct Reply {
    pub(crate) line: String,
    pub(crate) blobs: Vec<Vec<u8>>,
}

impl From<String> for Reply {
    fn from(line: String) -> Self {
        Reply { line, blobs: Vec::new() }
    }
}

impl Reply {
    /// The reply to request `id`: its result with the payloads collected
    /// while building it, or its error.
    pub(crate) fn result(id: u64, result: Result<Value, String>, blobs: Vec<Vec<u8>>) -> Self {
        match result {
            Ok(result) => Reply { line: serde_json::json!({ "id": id, "ok": true, "result": result }).to_string(), blobs },
            Err(error) => serde_json::json!({ "id": id, "ok": false, "error": error }).to_string().into(),
        }
    }
}

fn write_frame<W: Write, B: AsRef<[u8]>>(out: &mut W, blobs: &[B], json: &str) -> io::Result<()> {
    let mut header = String::from("#B");
    for blob in blobs {
        header.push(' ');
        header.push_str(&blob.as_ref().len().to_string());
    }
    header.push('\n');
    out.write_all(header.as_bytes())?;
    for blob in blobs {
        out.write_all(blob.as_ref())?;
    }
    out.write_all(json.as_bytes())?;
    out.write_all(b"\n")
}

/// Writes one reply: a frame of raw payloads when it carries any, else as
/// [`write_line`].
pub(crate) fn write_reply<W: Write>(out: &mut W, reply: &Reply) -> io::Result<()> {
    if reply.blobs.is_empty() {
        return write_line(out, &reply.line);
    }
    if FRAMES_RAW_OUT.load(Ordering::Acquire) {
        return write_frame(out, &reply.blobs, &reply.line);
    }
    // Not reachable (payloads are only collected in raw mode); stay correct
    // anyway by putting them back as base64 strings.
    let mut value: Value = serde_json::from_str(&reply.line).map_err(io::Error::other)?;
    splice(&mut value, &reply.blobs, 0).map_err(io::Error::other)?;
    write_line(out, &value.to_string())
}

/// Writes one response line, as a frame when outbound frames are on (not
/// raw) and the line carries large base64 values.
pub(crate) fn write_line<W: Write>(out: &mut W, line: &str) -> io::Result<()> {
    if FRAMES_OUT.load(Ordering::Acquire)
        && !FRAMES_RAW_OUT.load(Ordering::Acquire)
        && line.len() >= OUTBOUND_LINE_MIN
        && let Some((json, blobs)) = lift_base64_values(line)
    {
        return write_frame(out, &blobs, &json);
    }
    out.write_all(line.as_bytes())?;
    out.write_all(b"\n")
}

fn is_base64_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'+' || byte == b'/' || byte == b'='
}

/// Finds `..._b64":"<long base64>"` in a compact JSON line and moves each
/// such value out. The pattern cannot occur inside a JSON string, where the
/// quotes would be escaped. Returns None when there is nothing to lift.
fn lift_base64_values(line: &str) -> Option<(String, Vec<&[u8]>)> {
    const KEY_END: &str = "_b64\":\"";
    let bytes = line.as_bytes();
    let mut blobs: Vec<&[u8]> = Vec::new();
    let mut json = String::new();
    let mut copied = 0usize;
    let mut search = 0usize;
    while let Some(found) = line[search..].find(KEY_END) {
        let value_start = search + found + KEY_END.len();
        let Some(length) = bytes[value_start..].iter().position(|&b| b == b'"') else { break };
        let value_end = value_start + length;
        search = value_end + 1;
        let value = &bytes[value_start..value_end];
        if value.len() < OUTBOUND_VALUE_MIN || !value.iter().all(|&b| is_base64_byte(b)) {
            continue;
        }
        // Up to the key's closing quote and colon, then the reference.
        json.push_str(&line[copied..value_start - 1]);
        json.push_str(&format!("{{\"$blob\":{}}}", blobs.len()));
        copied = value_end + 1;
        blobs.push(value);
        if search >= line.len() {
            break;
        }
    }
    if blobs.is_empty() {
        return None;
    }
    json.push_str(&line[copied..]);
    Some((json, blobs))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;

    fn read_all(bytes: &[u8]) -> Vec<InboundMessage> {
        read_all_limit(bytes, 1024 * 1024)
    }

    fn read_all_limit(bytes: &[u8], limit: u64) -> Vec<InboundMessage> {
        let mut cursor = Cursor::new(bytes.to_vec());
        let mut messages = Vec::new();
        loop {
            match read_message(&mut cursor, limit) {
                ReadOutcome::Message(message) => messages.push(message),
                ReadOutcome::Closed => return messages,
                ReadOutcome::Fatal(err) => panic!("{err}"),
            }
        }
    }

    #[test]
    fn plain_lines_read_as_before() {
        let messages = read_all(b"{\"id\":1}\n{\"id\":2}\n");
        assert_eq!(messages.len(), 2);
        assert!(messages.iter().all(|m| m.blobs.is_empty()));
        assert_eq!(messages[1].line, b"{\"id\":2}\n");
    }

    /// Tests that switch the process-wide outbound mode take this first.
    static MODE: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn a_frame_carries_its_payloads_into_the_next_line() {
        let floats: Vec<u8> = [1.5f32, -2.0, 0.25].iter().flat_map(|f| f.to_le_bytes()).collect();
        let mut input = format!("#B {} 3\n", floats.len()).into_bytes();
        input.extend_from_slice(&floats);
        input.extend_from_slice(b"\n\n\x00");
        input.extend_from_slice(b"{\"id\":3,\"method\":\"m\",\"params\":{\"a\":{\"$blob\":0},\"b\":[{\"c\":{\"$blob\":1}}]}}\n{\"id\":4}\n");
        let messages = read_all(&input);
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].blobs, vec![floats.clone(), b"\n\n\x00".to_vec()]);
        assert_eq!(messages[0].byte_len() as usize, messages[0].line.len() + floats.len() + 3);
        // A method with no direct handler gets the base64 strings it always had.
        let mut value: Value = serde_json::from_slice(&messages[0].line).unwrap();
        let attachments = prepare_inbound("m", &mut value["params"], messages[0].blobs.clone()).unwrap();
        assert_eq!(attachments.len(), 2);
        let engine = base64::engine::general_purpose::STANDARD;
        assert_eq!(value["params"]["a"], json!(engine.encode(&floats)));
        assert_eq!(value["params"]["b"][0]["c"], json!(engine.encode(b"\n\n\x00")));
        assert!(messages[1].blobs.is_empty());
    }

    #[test]
    fn direct_handlers_keep_their_references_and_read_raw_bytes() {
        let blobs = vec![vec![1u8, 2, 3, 4], vec![9u8; 8], vec![7u8, 7]];
        let mut params = json!({ "commands": [
            { "type": "update_native_graph_buffer", "initial_b64": { "$blob": 0 } },
            { "type": "set_layer_paint_mask", "points": { "$blob": 1 } },
            { "type": "upload_source_frame", "rgba_b64": "AQID" },
        ], "note": { "$blob": 2 } });
        let attachments = prepare_inbound("submit_commands", &mut params, blobs.clone()).unwrap();
        // Converted handler: reference kept. Others: restored to base64.
        assert_eq!(params["commands"][0]["initial_b64"], json!({ "$blob": 0 }));
        let engine = base64::engine::general_purpose::STANDARD;
        assert_eq!(params["commands"][1]["points"], json!(engine.encode(&blobs[1])));
        assert_eq!(params["note"], json!(engine.encode(&blobs[2])));
        {
            let _scope = AttachmentScope::enter(&attachments);
            let payload = payload_at(&params["commands"][0], "initial_b64").unwrap().unwrap();
            assert!(matches!(payload, Payload::Attached(..)));
            assert_eq!(&*payload, &blobs[0][..]);
            // The old base64 form still reads, as decoded bytes.
            let legacy = payload_at(&params["commands"][2], "rgba_b64").unwrap().unwrap();
            assert_eq!(&*legacy, &[1u8, 2, 3][..]);
            assert!(payload_at(&params["commands"][2], "missing").is_none());
            assert_eq!(payload.into_vec(), blobs[0]);
        }
        // Outside the request's scope a reference cannot be read.
        assert!(payload_at(&params["commands"][0], "initial_b64").unwrap().is_err());

        // submit_batch finds its commands under batch.commands; a direct
        // method keeps every reference.
        let mut batch = json!({ "batch": { "commands": [{ "type": "set_audio_spectrum", "fft_b64": { "$blob": 0 } }] } });
        prepare_inbound("submit_batch", &mut batch, vec![vec![5u8]]).unwrap();
        assert_eq!(batch["batch"]["commands"][0]["fft_b64"], json!({ "$blob": 0 }));
        let mut meshes = json!({ "meshes": [{ "key": "a", "positions_b64": { "$blob": 0 } }] });
        prepare_inbound("set_projection_sim_meshes", &mut meshes, vec![vec![0u8; 12]]).unwrap();
        assert_eq!(meshes["meshes"][0]["positions_b64"], json!({ "$blob": 0 }));
        // A command array sent as the params themselves.
        let mut bare = json!([{ "type": "upload_source_frame", "rgba_b64": { "$blob": 0 } }, { "type": "x", "d": { "$blob": 0 } }]);
        prepare_inbound("submit_commands", &mut bare, vec![vec![4u8]]).unwrap();
        assert_eq!(bare[0]["rgba_b64"], json!({ "$blob": 0 }));
        assert_eq!(bare[1]["d"], json!(engine.encode([4u8])));
    }

    #[test]
    fn a_reference_without_a_payload_is_refused() {
        let mut value = json!({"a": {"$blob": 2}});
        assert!(prepare_inbound("m", &mut value, vec![vec![1]]).is_err());
        // Also inside a command whose handler would read it directly.
        let mut value = json!({"commands": [{"type": "upload_source_frame", "rgba_b64": {"$blob": 1}}]});
        assert!(prepare_inbound("submit_commands", &mut value, vec![vec![1]]).is_err());
        // Without a frame nothing is touched.
        let mut value = json!({"a": {"$blob": 0}});
        prepare_inbound("m", &mut value, Vec::new()).unwrap();
        assert_eq!(value, json!({"a": {"$blob": 0}}));
    }

    #[test]
    fn malformed_or_oversized_frames_are_fatal() {
        for input in [&b"#B x\n"[..], b"#B \n", b"#B 2000000\n"] {
            let mut cursor = Cursor::new(input.to_vec());
            assert!(matches!(read_message(&mut cursor, 1024 * 1024), ReadOutcome::Fatal(_)), "{input:?}");
        }
        let mut cursor = Cursor::new(b"#B 1\nx#B 1\n".to_vec());
        assert!(matches!(read_message(&mut cursor, 1024 * 1024), ReadOutcome::Fatal(_)));
    }

    #[test]
    fn large_base64_values_are_lifted_out_of_a_response() {
        let engine = base64::engine::general_purpose::STANDARD;
        let pixels: Vec<u8> = (0..70_000u32).map(|i| (i * 7) as u8).collect();
        let small = engine.encode([1u8, 2, 3]);
        let line = json!({"id": 9, "ok": true, "result": {
            "width": 4, "rgba_b64": engine.encode(&pixels), "thumb_b64": small, "note": "a _b64\":\" b",
        }})
        .to_string();
        let (json, blobs) = lift_base64_values(&line).unwrap();
        assert_eq!(blobs.len(), 1);
        assert_eq!(blobs[0], engine.encode(&pixels).as_bytes());
        let parsed: Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["result"]["rgba_b64"], json!({"$blob": 0}));
        assert_eq!(parsed["result"]["thumb_b64"], json!(small));
        assert_eq!(parsed["result"]["note"], json!("a _b64\":\" b"));
        assert_eq!(parsed["result"]["width"], json!(4));
        assert!(lift_base64_values(&json!({"id": 1, "note": "x".repeat(70_000)}).to_string()).is_none());
    }

    #[test]
    fn written_frames_read_back_as_the_same_message() {
        let engine = base64::engine::general_purpose::STANDARD;
        let pixels: Vec<u8> = (0..90_000u32).map(|i| (i * 13) as u8).collect();
        let line = json!({"id": 5, "ok": true, "result": {"jpeg_b64": engine.encode(&pixels)}}).to_string();
        let _mode = MODE.lock().unwrap_or_else(|e| e.into_inner());
        set_outbound_mode(true, false);
        let mut out = Vec::new();
        write_line(&mut out, &line).unwrap();
        write_line(&mut out, "{\"id\":6}").unwrap();
        set_outbound_mode(false, false);
        assert!(out.starts_with(FRAME_HEADER));
        let messages = read_all(&out);
        assert_eq!(messages.len(), 2);
        // The lifted value is base64 text; read back it is the same string.
        let mut value: Value = serde_json::from_slice(&messages[0].line).unwrap();
        let text = String::from_utf8(messages[0].blobs[0].clone()).unwrap();
        assert_eq!(text, engine.encode(&pixels));
        value["result"]["jpeg_b64"] = json!(text);
        assert_eq!(value.to_string(), line);
        assert_eq!(messages[1].line, b"{\"id\":6}\n");
    }

    #[test]
    fn raw_replies_carry_snapshot_bytes_as_they_are() {
        let _mode = MODE.lock().unwrap_or_else(|e| e.into_inner());
        let engine = base64::engine::general_purpose::STANDARD;
        let pixels: Vec<u8> = (0..(1280 * 720 * 4) as u32).map(|i| (i * 31) as u8).collect();

        // Raw mode: the reply refers to the bytes and the frame carries them.
        set_outbound_mode(true, true);
        let (result, blobs) = capture_outbound(|| Ok(json!({ "width": 1280, "rgba_b64": outbound_bytes(pixels.clone()) })));
        assert_eq!(blobs.len(), 1);
        let reply = Reply::result(4, result, blobs);
        let mut out = Vec::new();
        write_reply(&mut out, &reply).unwrap();
        write_reply(&mut out, &Reply::from("{\"id\":5}".to_string())).unwrap();
        let messages = read_all_limit(&out, 64 * 1024 * 1024);
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0].blobs[0], pixels);
        let value: Value = serde_json::from_slice(&messages[0].line).unwrap();
        assert_eq!(value["result"]["rgba_b64"], json!({ "$blob": 0 }));
        assert_eq!(value["result"]["width"], json!(1280));
        // Raw mode never lifts base64 text out of other replies.
        let text_line = json!({ "id": 6, "result": { "bytes_b64": engine.encode(&pixels[..90_000]) } }).to_string();
        let mut out = Vec::new();
        write_line(&mut out, &text_line).unwrap();
        assert!(!out.starts_with(FRAME_HEADER));
        // Outside a collection there is nowhere to put the bytes: base64.
        assert_eq!(outbound_bytes(vec![1, 2, 3]), json!(engine.encode([1u8, 2, 3])));
        // An error reply drops what was collected.
        let (result, blobs) = capture_outbound(|| -> Result<Value, String> {
            let _ = outbound_bytes(vec![1]);
            Err("no".into())
        });
        let reply = Reply::result(7, result, blobs);
        assert!(reply.blobs.is_empty());

        // Base64 mode (an older broker): the same builder inlines base64, and
        // the writer lifts it as text, as before.
        set_outbound_mode(true, false);
        let (result, blobs) = capture_outbound(|| Ok(json!({ "rgba_b64": outbound_bytes(pixels.clone()) })));
        assert!(blobs.is_empty());
        let reply = Reply::result(8, result, blobs);
        let mut out = Vec::new();
        write_reply(&mut out, &reply).unwrap();
        let messages = read_all_limit(&out, 64 * 1024 * 1024);
        assert_eq!(messages[0].blobs[0], engine.encode(&pixels).into_bytes());
        set_outbound_mode(false, false);

        // No frames at all: one JSON line with the base64 string.
        let (result, blobs) = capture_outbound(|| Ok(json!({ "rgba_b64": outbound_bytes(vec![1, 2]) })));
        let mut out = Vec::new();
        write_reply(&mut out, &Reply::result(9, result, blobs)).unwrap();
        assert_eq!(out, format!("{}\n", json!({ "id": 9, "ok": true, "result": { "rgba_b64": engine.encode([1u8, 2]) } })).into_bytes());
    }

    #[test]
    fn the_hello_names_the_mode() {
        let _mode = MODE.lock().unwrap_or_else(|e| e.into_inner());
        // SAFETY: tests touching these variables hold MODE.
        unsafe {
            std::env::set_var(FRAMES_ENV, "1");
            std::env::set_var(FRAMES_RAW_ENV, "1");
        }
        assert_eq!(init_from_env().as_deref(), Some(r#"{"id":0,"ipc_frames":2}"#));
        unsafe { std::env::remove_var(FRAMES_RAW_ENV) };
        assert_eq!(init_from_env().as_deref(), Some(r#"{"id":0,"ipc_frames":1}"#));
        unsafe {
            std::env::remove_var(FRAMES_ENV);
            std::env::set_var(FRAMES_RAW_ENV, "1");
        }
        // Raw without frames means nothing.
        assert_eq!(init_from_env(), None);
        assert!(!FRAMES_RAW_OUT.load(Ordering::Acquire));
        unsafe { std::env::remove_var(FRAMES_RAW_ENV) };
    }
}
