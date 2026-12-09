type TgReply = {
    ok?: boolean;
    description?: string;
    result?: Record<string, unknown>;
};
type Tg = (method: string, body: Record<string, unknown>) => Promise<TgReply>;
declare const MARK = "\uD83D\uDDC2 Watchtower topics. Please do not delete or unpin this message.";
declare const keyOf: (name: string) => string;
declare const looksLikeAddress: (name: string) => boolean;
type Entry = {
    name: string;
    id: number;
};
declare function parse(text: string): Map<string, Entry>;
interface Registry {
    ensure(name: string, o?: {
        known?: number;
        create?: boolean;
    }): Promise<{
        id?: number;
        why?: string;
        made?: boolean;
    }>;
    list(): Promise<{
        ok: true;
        forum: boolean;
        entries: Entry[];
    } | {
        ok: false;
        why: string;
    }>;
    adopt(known: Record<string, number>): Promise<{
        added: string[];
        why?: string;
    }>;
    forget(name: string): void;
}
declare function createRegistry(tg: Tg, chat: string | number, o?: {
    settleMs?: number;
}): Registry;

export { type Entry, MARK, type Registry, type Tg, type TgReply, createRegistry, keyOf, looksLikeAddress, parse };
