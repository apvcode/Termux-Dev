# devx remote: how the phone talks to this computer

The host (`devx remote start`) keeps sessions and runs the agent. The phone app is only a screen and a keyboard for it.
This is the wire format; `src/remote/` (TypeScript) and the Android app implement the same.

## Layers

```
app messages   JSON objects:  req / res / ev / g / rpc
encrypted      AES-256-GCM frames, keys from the handshake
handshake      P-256 ECDH + ECDSA, both sides prove who they are
link           whole binary messages: direct WebSocket, or the relay
```

A link is any pipe that carries messages. Nothing above it trusts it, so the relay (a public MQTT broker) sees only
who talks to which topic and how much.

## Pairing

`devx remote pair` prints a QR code with this text:

```
devx1:<base64url(JSON)>   JSON = { v:1, hp:<host public key>, t:<one-time token>, n:<computer name>, a:["ip:port",...], r:[broker ids] }
```

`hp` is the host's P-256 public key (65 bytes, uncompressed, base64url) and is **pinned** by the phone: every later
connection is checked against it. `t` is 16 random bytes, valid for 5 minutes, once. The phone makes its own P-256
signing key (in Android: the Keystore, never leaves the phone) and a random 16-byte device id (32 hex characters).

Connecting with a token also needs the person at the computer: both screens show the same six digits (derived from
the handshake) and the computer waits for `y`. A copied QR code alone gets nobody in.

## Handshake (every connection)

Packets: first byte is the type. `0x01` hello, `0x02` hello2, `0x03` data, `0x04` deny (JSON `{k:"deny",why}`).

1. phone to host, `0x01` + JSON `helloBody` = `{"k":"hello","v":1,"did":<32 hex>,"e":<ephemeral public key b64>,"n":<16 random bytes b64>}`
   (these exact bytes are signed and hashed: send and keep them as they are)
2. host to phone, `0x02` + JSON `{"k":"hello2","e":<eph key b64>,"n":<16 bytes b64>,"sig":<b64>}`, where
   `sig` = ECDSA-SHA256 (DER) over `"devx1-host" || helloBody || eS(65) || nS(16)` with the host's key.
   The phone checks it with the pinned `hp`; a wrong signature ends the connection.
3. Both sides: `salt = SHA256(helloBody || eS || nS)`, `shared = ECDH(eC, eS)` (32 bytes),
   `okm = HKDF-SHA256(ikm=shared, salt, info="devx1 keys", length=68)`:
   `c2s = okm[0..32]`, `s2c = okm[32..64]`, `sas = (uint32 big-endian of okm[64..68]) mod 1000000`, six digits, zero padded.
4. phone to host, `0x03` + encrypted frame (c2s) of `{"k":"auth","sig":<b64>}` where `sig` = ECDSA-SHA256 (DER) over
   `"devx1-client" || salt` with the phone's key. When pairing, also `"pair":{"tok":<b64>,"spk":<phone public key b64>,"name":<text>}`.
5. host to phone, encrypted (s2c): `{"k":"ready","paired":bool,"host":{name,os,version,home,hostId,protocol,addresses}}`, or
   `{"k":"denied","why":"token"|"refused"}`, or a plain `0x04` deny for an unknown device.

Frames: `seq (8 bytes, big-endian) || ciphertext || tag (16)`, AES-256-GCM, nonce = `00 00 00 00 || seq`, AAD = `seq`.
Each direction counts from 0; a frame whose `seq` is not above the last accepted one is dropped (no replays).
The plaintext of a frame is one UTF-8 JSON object.

`{"k":"ping","t":ms}` / `{"k":"pong","t":ms}` every 15 s in both directions; 45 s without a pong or 180 s of total silence ends the connection.

## Links

**Direct**: WebSocket, binary messages, one packet per message. The host listens on port 47821 (all interfaces); the QR
lists its LAN addresses. Also works through a VPN (Tailscale) or a forwarded port: the user adds the address by hand.

**Relay**: MQTT 3.1.1 over WebSocket (ids in `relay.ts`: `0` = `wss://broker.hivemq.com:8884/mqtt`, `1` = `wss://test.mosquitto.org:8081`, `2` = `wss://broker.emqx.io:8084/mqtt`). `hostId` = first 24 hex characters of SHA-256 of the host public key.
- the phone picks a random 8-byte `conn`, subscribes to `devx/v1/<hostId>/dn/<conn hex>`, publishes to `devx/v1/<hostId>/up`
- every MQTT payload is a chunk: `0x01 || conn(8) || msgId u32 || index u16 || total u16 || data` (data at most 12 KB); messages are
  cut and joined by this header. `0x02 || conn(8)` means "goodbye".
- unauthenticated relay connections (before the first complete packet) expire after 15 s (`PRE_AUTH_IDLE_MS`); active connections expire after 120 s of silence (`CONN_IDLE_MS`). At most 40 concurrent connections are held per broker; when full, the oldest unauthenticated connection is evicted to make room for a new handshake.
- QoS 0. A lost frame shows up as a gap in the session event numbers; the app then asks for a fresh snapshot or uses `session.replay`.

## App messages (inside the encrypted channel)

Phone to host: `{"k":"req","id":n,"m":"method","p":{...}}`, answered by `{"k":"res","id":n,"ok":true,"r":...}` or `{"ok":false,"err":"text"}`.
Host to phone: session events `{"k":"ev","s":<session id>,"n":<seq>,"e":{"e":"kind",...}}`; global news `{"k":"g","e":{"e":"sessions"}}`;
questions to the phone `{"k":"rpc","id":..,"m":"memory","p":{action,query}}`, answered with `{"k":"rpc.res","id":..,"ok":true,"r":...}`.

Methods: `hello {name, memory}`; `sessions.list {q?}`; `session.open {id? | cwd?, plan?, yolo?, extra?, orchestra?}` (returns the snapshot and attaches);
`session.detach`; `session.delete {id}`; `session.reset`; `session.send {s,text,files:[uid]}`; `session.stop`; `session.mode {plan,yolo,extra}` (`extra:true` — "Everything" — is allowed now, see below);
`session.model {provider,model}`; `session.effort {level}`; `session.rename`; `session.compact`; `session.undo`; `session.info`; `session.tasks`;
`session.stopTask`; `session.trust`; `session.snapshot`; `session.expand {line}`; `commands.list`; `perm.answer {s,id,answer}`;
`ask.answer {s,id,answers}`; `plan.decide {s,id,choice,note?}` (choice: `go`, `compact` = shorten the context first and then go, or `edit`; optional `note` up to 4000 chars); `dirs.list {path?}`; `providers.list`; `models.list {provider?, force?}`;
`provider.add`, `provider.key` and `provider.remove` (all three need a yes on the computer: see below); `upload.begin/chunk/end` (base64 chunks of up to 1 MB; 5 GB at most, resumable);
`file.get {s,id,offset,len}` (a piece of a picture or file of the chat, see below); `media.resolve {s,paths}`.

Additional RPC methods:
- **Global & discovery**: `attention`, `session.pin`, `models.listAll {force?}`.
- **Session lifecycle, history & orchestration**: `session.replay {s, fromSeq}`, `session.orchestra`, `session.subagents`, `session.subagentInspect {s, id}`, `session.subagentSend {s, id, message}`, `session.subagentStop {s, id}`, `session.compact.cancel`, `session.regenerate {s, turnIndex}`, `session.edit {s, turnIndex, text}`, `session.queueRemove {s, id}`, `session.queueSendNow {s, id}`.
- **Side questions & workspace tools**: `session.btw {s, question}`, `session.btw.stop`, `session.btw.reset`, `session.diff`, `session.commitPreview {s, message?}`, `session.commit {s, message}`, `session.initAgents`, `session.rewindList`, `session.rewindTo {s, turnIndex, restoreFiles?}`, `session.permissions {s, action?}`, `session.memory {s, action?, fact?}`, `session.doctor`, `session.export {s, format?}`, `session.files {s, query?}`.
- **Git browser**: `git.repos`, `git.status`, `git.log`, `git.show`, `git.diff`, `git.stage`, `git.unstage`, `git.stageAll`, `git.unstageAll`, `git.commit`, `git.push`, `git.pull`, `git.fetch`, `git.init`.
- **Filesystem browser**: `fs.list`, `fs.read`.
- **Peer sync (`serve/server.ts`)**: `sync.peer.info`, `sync.peer.getBatch`, `sync.peer.putBatch`, `sync.peer.list`, `sync.peer.get`, `sync.peer.put`, `sync.peer.delete`, `sync.peer.pull`.

Session events (`e.e`): `turn_start turn_end user text reasoning tool_gen tool_start tool_end usage state title queued queued_taken
perm perm_done ask ask_done plan plan_done compact undone reset note system error reconnecting reconnected gone media reload`.
`text`/`reasoning` carry deltas `d`. `n` rises by one per event; a gap means a lost packet: ask for `session.replay` or `session.snapshot`.

Global events (`{"k":"g","e":...}`): `sessions`, `sync.request`, `sync.cancel`, and (for local desktop clients) `remote.devices`.

A `perm` card is denied by the host itself when nobody answers: it carries `timeoutMs` (the whole wait, a minute by default; `0` = no
limit) and `deadline` (the same moment on the host's clock). The phone should count from `timeoutMs` so its own clock does not matter;
`perm_done` then says `{"answer":"deny","why":"timeout"}`, and a `session.snapshot` taken later no longer has `live.perm`.

## Pictures and files from the computer
When the agent looks at a picture (`read_file` on an image) or hands over a file (`send_file`, which exists only in a chat that is open on a phone),
the host emits `{"e":"media","id","name","mime","size","by":"look"|"send"}` and the chat items carry `{"k":"media",...}` right after the tool
(so a chat opened later shows them too). The path on the computer is never sent. The phone fetches the bytes with
`file.get {s,id,offset,len}` (len at most 1 MB on direct links, which is about 1.4 MB as base64; capped to 256 KB, `RELAY_MEDIA_CHUNK_BYTES`, over the relay), answered `{id,name,mime,size,offset,data,done}` with `data`
in base64, until `offset+length` reaches `size` (`done:true`). A file is read from the disk at that offset: nothing is loaded whole, so a
5 GB film is fetched as cheaply as a small picture. The phone keeps a `.part` file while it fetches and goes on from that byte if the transfer
breaks off.
`media.resolve {s,paths:[...]}` answers `{items:[{path,id,name,mime,size}|{path,error}]}`: it makes pictures that the agent named by path in an answer (`devx-image` blocks with `pc:` sources) fetchable. Only ids that this chat's tools showed or sent, or that were resolved this way, are served; files are at most 5 GB.

## A chat that lives in a terminal

A chat open in a terminal on the computer (`devx` in a shell, with `devx remote start` running) is a session like any other, and the
phone can also change it: `session.mode`, `session.model` and `session.effort` are passed to the terminal as `{t:"control",id,what,...}`,
the terminal applies them on its own screen (`/plan`, the model, the reasoning level) and answers `{t:"reply",id,ok,r,err}` — a refusal
is a sentence the phone shows, not a button that seems dead. Its state (`e:"state"`) carries the same `effort` object as a session of its
own, so the phone draws the levels the model really has.

`plan.decide` on such a chat is passed on as `{t:"plan",id,choice}`: the terminal switches off plan mode and puts `Go!` in its prompt.

Files work the other way too: a `send_file` in a terminal chat emits `{e:"media",...}` after the `tool_end`, and `file.get` /
`media.resolve` are answered by the terminal from its own map of the files it showed (`ask` with `what:"file"` and `what:"mediaResolve"`).
While the terminal is connected to a host, `send_file` is in the model's tools (there is somebody to send to); it leaves the list when
the link is lost.

## What the phone shares

`hello {name, memory:true}`: the name goes into the system prompt of the chat, and the agent gets a `phone_memory` tool that asks the
phone (`rpc`) for its notes only while the phone is attached and agrees. Nothing is copied to the computer.

## What needs a yes on the computer

A paired phone is trusted with the chat, not with the computer. Five wishes are answered only after the person at a `devx`
terminal (one that works in a chat, i.e. `hello` on the control socket) says yes:

- `/mcp add ...` and `/mcp import` (`session.mcp`): a program is about to run on this computer.
- `provider.add`: an address and perhaps an API key go into `~/.devxrc.json`.
- `provider.key`: an API key goes into `~/.devxrc.json` (`p.id` is validated before prompting the person at the computer).
- `provider.remove`: the provider and its key are deleted from `~/.devxrc.json` (a key is never read back: deleting it cannot be undone).

A wish that cannot be carried out is turned down before the question is shown (an address that is not http(s), an empty name, a
provider that is not there): the person is only asked about things that will then happen.
- `session.trust`: the folder becomes trusted, and its `.devx.json` may then set hooks (commands), `autoApprove`, `baseUrl` and the API key.

A chat that runs in a terminal (`terminal: true`) has none of the last three: its MCP servers and its trust are decided at that
terminal, so `session.mcp` and `session.trust` fail with `This chat is open in the terminal: change that there.` before any card
is shown. Text the phone writes into such a chat is passed on as words, never carried out as a slash command, and a file it sends
becomes an `@path` mention of the prompt (the file itself is in `<cwd>/.devx/uploads/`). An `@path` written by a phone reaches only
the files of that chat's folder and never a secret (`~/.ssh`, a `.env`, `~/.devxrc.json`): the mention is dropped, the words stay.
What is typed at the computer keeps reaching any file its author can read.

The host shows the question to every terminal connected to it (not only one of this chat: the person may be in another one) over the control socket: `{"ev":"confirm-request","id","kind":"mcp"|"provider"|"trust","title","lines":[...],"from":"<phone name>"}`,
and the first answer ends it: `{"cmd":"confirm-decision","qid":<id>,"ok":true|false}`; every terminal then gets `{"ev":"confirm-done","id","ok"}`.
Anything but a yes fails the phone's request, and the sentence it fails with says which no it was, so the phone can tell the three apart:

| What happened | `err` of the failed request |
| --- | --- |
| the person answered no | `Not allowed: the person at the computer said no.` |
| no terminal in this chat, so nobody could answer | `Not allowed: no devx terminal is open in this chat, so nobody answered.` |
| a minute passed without an answer | `Not allowed: nobody answered at the computer within a minute.` |
| the last terminal closed while the question waited | `Not allowed: no devx terminal is open in this chat, so nobody answered.` |
| a second question came while one was still waiting | `Not allowed: the computer is already asking the person something else.` |

One question is shown at a time: the second wish is turned down (the phone is told why, not that the person said no) and the
first one keeps waiting for its answer.

`session.mode {extra:true}` ("Everything": no question at all) can be switched on from the phone: the person who holds the phone is the one
who owns the computer. The app asks once more before it is set (a second tap in a dialog), and it is switched off by any step down.
`extra:false`, `yolo` and `plan` go through as before.

An approval card on the phone offers "Allow" and "For this chat", never "Always": an allowance that outlives the chat writes the
command into `~/.devxrc.json`, and that is a change to the computer like any other. A phone that answers `always` anyway gets the
allowance for the chat only.

Text a phone sends is words everywhere: the chat already strips escape sequences and the marks that reorder a line before the
message is shown on the computer (a terminal would read them as commands), and the same is done with a phone's name and with a
title it gives a chat.

`media.resolve` hands over only a file of the chat's folder (`cwd`, symlinks followed) or one this chat already showed; any other
path on the computer (a key in `~/.ssh`, `~/.devxrc.json`) is refused by name alone.
