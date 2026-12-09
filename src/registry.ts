// The list of topics, kept in Telegram itself so nobody has to set anything up: one message written by the bot and pinned in the group's General
// topic, one line per app ("Passa: 9"). An app reads it the first time it speaks. If its name is there it posts in that topic. If not, the topic
// is made once and added. Two servers making the same app's topic at the same moment end with the lowest id and the extra topic deleted.
export type TgReply = { ok?: boolean; description?: string; result?: Record<string, unknown> };
export type Tg = (method: string, body: Record<string, unknown>) => Promise<TgReply>;

export const MARK = "🗂 Watchtower topics. Please do not delete or unpin this message.";
// Names are matched without caring about capitals or extra spaces ("passa", "Passa ").
export const keyOf = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
// A topic is named after the app, never its address.
export const looksLikeAddress = (name: string) => /^https?:\/\//i.test(name) || /\.(app|com|dev|io|net|org|co|gh|xyz|shop|store)\b/i.test(name) || /\bvercel\b/i.test(name);

export type Entry = { name: string; id: number };
type Read = { ok: true; forum: boolean; entries: Map<string, Entry>; messageId?: number } | { ok: false; why: string };

export function parse(text: string): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const line of text.split(/\r?\n/).slice(1)) {
    const m = line.match(/^(.+):\s*(\d+)\s*$/);
    if (m && Number(m[2]) > 1) out.set(keyOf(m[1] as string), { name: (m[1] as string).trim(), id: Number(m[2]) });
  }
  return out;
}
const render = (entries: Map<string, Entry>) => [MARK, ...[...entries.values()].sort((a, b) => a.id - b.id).map((e) => `${e.name}: ${e.id}`)].join("\n");

export interface Registry {
  // Where is this app's topic? Reads the registry; makes the topic and adds it when it is not there (create), or adds the id the app already
  // used (known). `why` says what failed when Telegram would not do it: the alert then goes to General with that reason.
  ensure(name: string, o?: { known?: number; create?: boolean }): Promise<{ id?: number; why?: string; made?: boolean }>;
  list(): Promise<{ ok: true; forum: boolean; entries: Entry[] } | { ok: false; why: string }>;
  // Add topics that are not in the registry yet (the monitor does this once with the ones it remembered before the registry existed).
  adopt(known: Record<string, number>): Promise<{ added: string[]; why?: string }>;
  // The topic is gone or wrong: read the registry again next time.
  forget(name: string): void;
}

export function createRegistry(tg: Tg, chat: string | number, o: { settleMs?: number } = {}): Registry {
  const settleMs = o.settleMs ?? 600;
  const cache = new Map<string, number>();
  let forumKnown: boolean | undefined;
  // One thing at a time in this process, so servers' own threads never race each other.
  let chain: Promise<unknown> = Promise.resolve();
  const alone = <T>(job: () => Promise<T>): Promise<T> => {
    const run = chain.then(job, job);
    chain = run.catch(() => undefined);
    return run;
  };
  const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  const say = (r: TgReply, what: string) => `${what}: ${r.description ?? "Telegram did not answer"}`;
  const call = async (method: string, body: Record<string, unknown>): Promise<TgReply> => {
    try {
      return await tg(method, body);
    } catch (e) {
      return { ok: false, description: `could not reach Telegram (${(e as Error)?.name ?? "error"})` };
    }
  };

  async function read(): Promise<Read> {
    const r = await call("getChat", { chat_id: chat });
    if (!r.ok) return { ok: false, why: say(r, "could not read the group") };
    const res = r.result ?? {};
    const forum = res.is_forum === true;
    forumKnown = forum;
    const pin = res.pinned_message as { text?: string; message_id?: number } | undefined;
    if (pin?.text?.startsWith(MARK)) return { ok: true, forum, entries: parse(pin.text), messageId: pin.message_id };
    return { ok: true, forum, entries: new Map() };
  }

  // Writes the list: edits the pinned message, or makes and pins it the first time.
  async function write(entries: Map<string, Entry>, messageId?: number): Promise<{ ok: true; messageId: number } | { ok: false; why: string }> {
    const text = render(entries);
    if (messageId) {
      const r = await call("editMessageText", { chat_id: chat, message_id: messageId, text });
      if (r.ok || /not modified/i.test(r.description ?? "")) return { ok: true, messageId };
      if (!/not found|can't be edited/i.test(r.description ?? "")) return { ok: false, why: say(r, "could not update the topic list") };
    }
    const sent = await call("sendMessage", { chat_id: chat, text, disable_notification: true });
    const id = Number(sent.result?.message_id);
    if (!sent.ok || !Number.isInteger(id)) return { ok: false, why: say(sent, "could not write the topic list") };
    const pinned = await call("pinChatMessage", { chat_id: chat, message_id: id, disable_notification: true });
    if (!pinned.ok) return { ok: false, why: say(pinned, "could not pin the topic list (the bot needs the right to pin messages)") };
    return { ok: true, messageId: id };
  }

  const drop = async (id: number) => {
    await call("deleteForumTopic", { chat_id: chat, message_thread_id: id });
  };

  async function ensureNow(name: string, opts: { known?: number; create?: boolean }): Promise<{ id?: number; why?: string; made?: boolean }> {
    const k = keyOf(name);
    if (!opts.known && cache.has(k)) return { id: cache.get(k) };
    if (forumKnown === false && !opts.known) return {};
    const reg = await read();
    if (!reg.ok) return opts.known ? { id: opts.known } : { why: reg.why };
    if (!reg.forum) return opts.known ? { id: opts.known } : {};
    const there = reg.entries.get(k);
    // An older setting for this app's topic is kept, and put in the list if it is not there.
    if (opts.known) {
      if (!there) {
        const next = new Map(reg.entries).set(k, { name: name.trim(), id: opts.known });
        await write(next, reg.messageId);
      }
      cache.set(k, opts.known);
      return { id: opts.known };
    }
    if (there) {
      cache.set(k, there.id);
      return { id: there.id };
    }
    if (opts.create === false) return {};

    const made = await call("createForumTopic", { chat_id: chat, name: name.trim().slice(0, 128) });
    const mine = Number(made.result?.message_thread_id);
    if (!made.ok || !Number.isInteger(mine)) return { why: say(made, "could not make the topic") };

    // Add it, then look again: if somebody else made the same app's topic at the same moment, the lowest id stays and the extra one is deleted.
    let stable = 0;
    for (let round = 0; round < 5 && stable < 2; round++) {
      const fresh = await read();
      if (!fresh.ok) return { id: mine, why: fresh.why, made: true };
      const cur = fresh.entries.get(k)?.id;
      if (cur !== undefined && cur < mine) {
        await drop(mine);
        cache.set(k, cur);
        return { id: cur };
      }
      if (cur === mine) stable += 1;
      else {
        stable = 0;
        const w = await write(new Map(fresh.entries).set(k, { name: name.trim(), id: mine }), fresh.messageId);
        if (!w.ok) return { id: mine, why: w.why, made: true };
      }
      await wait(settleMs);
    }
    cache.set(k, mine);
    return { id: mine, made: true };
  }

  return {
    ensure: (name, opts = {}) => alone(() => ensureNow(name, opts)),
    list: () =>
      alone(async () => {
        const r = await read();
        return r.ok ? { ok: true as const, forum: r.forum, entries: [...r.entries.values()].sort((a, b) => a.id - b.id) } : r;
      }),
    adopt: (known) =>
      alone(async () => {
        const reg = await read();
        if (!reg.ok) return { added: [], why: reg.why };
        if (!reg.forum) return { added: [] };
        const next = new Map(reg.entries);
        const added: string[] = [];
        for (const [name, id] of Object.entries(known)) {
          if (!Number.isInteger(id) || id <= 1 || looksLikeAddress(name) || next.has(keyOf(name))) continue;
          next.set(keyOf(name), { name, id });
          added.push(name);
        }
        if (!added.length) return { added };
        const w = await write(next, reg.messageId);
        return w.ok ? { added } : { added: [], why: w.why };
      }),
    forget: (name) => void cache.delete(keyOf(name)),
  };
}
