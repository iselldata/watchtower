import { WatchtowerOptions, ProviderState, Severity, WatchWho, WatchExtra, Issue, WatchPlace } from './index.js';
import { Entry } from './registry.js';

interface MonitorApp {
    name: string;
    url: string;
}
interface MonitorJob {
    every: string | number;
    grace?: string | number;
    app?: string;
}
interface MonitorStore {
    load(): unknown | Promise<unknown>;
    save(state: unknown): void | Promise<void>;
    inbox?: {
        add(item: unknown): void | Promise<void>;
        take(): unknown[] | Promise<unknown[]>;
    };
    shared?: {
        claim(key: string, ttlMs: number): boolean | Promise<boolean>;
        get(key: string): string | undefined | Promise<string | undefined>;
        set(key: string, value: string | undefined): void | Promise<void>;
    };
}
interface MonitorOptions extends WatchtowerOptions {
    apps?: MonitorApp[];
    ignore?: string[];
    jobs?: Record<string, MonitorJob>;
    failures?: number;
    checkEveryMs?: number;
    key?: string;
    statePath?: string;
    store?: MonitorStore;
    digestHour?: number;
    topics?: Record<string, number>;
    allowedUsers?: (string | number)[];
    now?: () => number;
}
type AppState = {
    fails: number;
    firstFail?: number;
    down?: number;
    lastOk?: number;
    why?: string;
    missing?: number;
};
type JobState = {
    last: number;
    every: number;
    grace: number;
    app?: string;
    late?: number;
};
type Bucket = {
    t: string;
    s: Severity;
    n: number;
    h: number;
    ids: string[];
};
type Status = "new" | "contacted" | "helped" | "told";
type Item = {
    id: string;
    app: string;
    pid: string;
    pk: string;
    who: WatchWho;
    title: string;
    tell?: string;
    first: number;
    last: number;
    count: number;
    status: Status;
    closedAt?: number;
    fixed?: boolean;
};
type Draft = {
    id: string;
    app: string;
    title: string;
    items: string[];
    skipped: number;
    text: string;
    state: "draft" | "sending" | "sent" | "cancelled";
    prompt?: number;
    at: number;
};
type State = {
    apps: Record<string, AppState>;
    jobs: Record<string, JobState>;
    providers: Record<string, ProviderState>;
    digestDay?: string;
    weekDay?: string;
    registered: Record<string, {
        url: string;
        at: number;
        notify?: string;
        topic?: number;
    }>;
    topicsAdopted?: boolean;
    adoptedNames?: string[];
    queue: {
        html: string;
        first: number;
        failures: number;
        thread?: number;
        project?: string;
        markup?: unknown;
    }[];
    days: Record<string, Record<string, Record<string, Bucket>>>;
    followups: Record<string, Item>;
    seenp: Record<string, Record<string, string[]>>;
    mutes: Record<string, Record<string, number>>;
    drafts: Record<string, Draft>;
    alerts: Record<string, {
        app: string;
        pk: string;
        ids: string[];
        people: WatchWho[];
        at: number;
    }>;
};
declare function createMonitor(options?: MonitorOptions): {
    tick: () => Promise<void>;
    handle: (request: Request) => Promise<Response>;
    digest: (force?: boolean) => Promise<void>;
    start: (port?: number) => {
        stop: () => void;
    };
    state: () => State;
    watch: {
        topics: {
            list: () => Promise<{
                ok: true;
                forum: boolean;
                entries: Entry[];
            } | {
                ok: false;
                why: string;
            } | {
                readonly ok: false;
                readonly why: "no Telegram group with topics is set up";
            }>;
            adopt: (known: Record<string, number>) => Promise<{
                added: string[];
                why?: string;
            } | {
                added: string[];
                why: string;
            }>;
        };
        reportError: (where: string, error: unknown, extra?: WatchExtra) => void;
        reportRejected: (where: string, issues: Issue[]) => void;
        reportBrowserError: (body: unknown, userAgent: string | null) => void;
        handleBrowserErrorReport: (request: Request) => Promise<Response>;
        handleErrorReportTest: (request: Request) => Promise<Response>;
        onRequestError: (error: unknown, request: {
            path: string;
            method: string;
        }, context: {
            routerKind?: string;
            routePath?: string;
            routeType?: string;
        }) => void;
        watchConsole: () => void;
        setWho: (fn: WatchtowerOptions["who"]) => void;
        reportSlow: (route: string, ms: number, extra?: {
            who?: WatchWho;
            affected?: WatchWho[];
            page?: string;
            limitMs?: number;
            where?: WatchPlace;
            severity?: Severity;
        }) => void;
        timed: <T>(route: string, fn: () => T | Promise<T>, extra?: Parameters<(route: string, ms: number, extra?: {
            who?: WatchWho;
            affected?: WatchWho[];
            page?: string;
            limitMs?: number;
            where?: WatchPlace;
            severity?: Severity;
        }) => void>[2]) => Promise<T>;
        timedHandler: <A extends unknown[], R>(route: string, handler: (...args: A) => R | Promise<R>, extra?: Parameters<(route: string, ms: number, extra?: {
            who?: WatchWho;
            affected?: WatchWho[];
            page?: string;
            limitMs?: number;
            where?: WatchPlace;
            severity?: Severity;
        }) => void>[2]) => (...args: A) => Promise<R>;
        healthCheck: (checks?: Record<string, () => unknown>, o?: {
            timeoutMs?: number;
        }) => (_request?: Request) => Promise<Response>;
        checkIn: (job: string, o?: {
            every?: string | number;
            grace?: string | number;
        }) => Promise<boolean>;
        reportProvider: (provider: string, check: string, state: ProviderState, detail?: string, o?: {
            app?: string;
        }) => Promise<boolean>;
        providerBalance: (provider: string, balance: number, o: {
            min: number;
            unit?: string;
            check?: string;
            app?: string;
        }) => Promise<boolean>;
        providerSender: (provider: string, approved: boolean, o?: {
            sender?: string;
            check?: string;
            app?: string;
        }) => Promise<boolean>;
        providerKeyExpiry: (provider: string, expires: Date | string | number, o?: {
            warnDays?: number;
            check?: string;
            app?: string;
        }) => Promise<boolean>;
        sendDigest: (rows?: string[]) => Promise<void>;
        announce: (o: {
            project?: string;
            severity?: Severity;
            status: string;
            label: string;
            means: string;
            todo?: string;
            who?: WatchWho;
            everyone?: string;
            place?: {
                app?: string;
                page?: string;
                feature?: string;
                code?: string;
            };
            how: [string, string][];
        }) => Promise<void>;
        say: (html: string, o?: {
            project?: string;
        }) => Promise<void>;
        followedUp: (who: WatchWho | WatchWho[]) => Promise<boolean>;
        notifyHandler: (sender: (job: {
            who: WatchWho;
            text: string;
            channel: "whatsapp" | "sms";
            app: string;
        }) => void | Promise<void>) => (request: Request) => Promise<Response>;
        flush: () => Promise<void>;
        providerStates: Map<string, ProviderState>;
        queue: {
            html: string;
            first: number;
            failures: number;
            thread?: number;
            project?: string;
            markup?: unknown;
        }[];
        register: (o?: {
            url?: string;
        }) => Promise<boolean>;
    };
};
declare function vercelMonitor(options: MonitorOptions): {
    GET: (request: Request) => Promise<Response>;
    POST: (request: Request) => Promise<Response>;
    monitor: {
        tick: () => Promise<void>;
        handle: (request: Request) => Promise<Response>;
        digest: (force?: boolean) => Promise<void>;
        start: (port?: number) => {
            stop: () => void;
        };
        state: () => State;
        watch: {
            topics: {
                list: () => Promise<{
                    ok: true;
                    forum: boolean;
                    entries: Entry[];
                } | {
                    ok: false;
                    why: string;
                } | {
                    readonly ok: false;
                    readonly why: "no Telegram group with topics is set up";
                }>;
                adopt: (known: Record<string, number>) => Promise<{
                    added: string[];
                    why?: string;
                } | {
                    added: string[];
                    why: string;
                }>;
            };
            reportError: (where: string, error: unknown, extra?: WatchExtra) => void;
            reportRejected: (where: string, issues: Issue[]) => void;
            reportBrowserError: (body: unknown, userAgent: string | null) => void;
            handleBrowserErrorReport: (request: Request) => Promise<Response>;
            handleErrorReportTest: (request: Request) => Promise<Response>;
            onRequestError: (error: unknown, request: {
                path: string;
                method: string;
            }, context: {
                routerKind?: string;
                routePath?: string;
                routeType?: string;
            }) => void;
            watchConsole: () => void;
            setWho: (fn: WatchtowerOptions["who"]) => void;
            reportSlow: (route: string, ms: number, extra?: {
                who?: WatchWho;
                affected?: WatchWho[];
                page?: string;
                limitMs?: number;
                where?: WatchPlace;
                severity?: Severity;
            }) => void;
            timed: <T>(route: string, fn: () => T | Promise<T>, extra?: Parameters<(route: string, ms: number, extra?: {
                who?: WatchWho;
                affected?: WatchWho[];
                page?: string;
                limitMs?: number;
                where?: WatchPlace;
                severity?: Severity;
            }) => void>[2]) => Promise<T>;
            timedHandler: <A extends unknown[], R>(route: string, handler: (...args: A) => R | Promise<R>, extra?: Parameters<(route: string, ms: number, extra?: {
                who?: WatchWho;
                affected?: WatchWho[];
                page?: string;
                limitMs?: number;
                where?: WatchPlace;
                severity?: Severity;
            }) => void>[2]) => (...args: A) => Promise<R>;
            healthCheck: (checks?: Record<string, () => unknown>, o?: {
                timeoutMs?: number;
            }) => (_request?: Request) => Promise<Response>;
            checkIn: (job: string, o?: {
                every?: string | number;
                grace?: string | number;
            }) => Promise<boolean>;
            reportProvider: (provider: string, check: string, state: ProviderState, detail?: string, o?: {
                app?: string;
            }) => Promise<boolean>;
            providerBalance: (provider: string, balance: number, o: {
                min: number;
                unit?: string;
                check?: string;
                app?: string;
            }) => Promise<boolean>;
            providerSender: (provider: string, approved: boolean, o?: {
                sender?: string;
                check?: string;
                app?: string;
            }) => Promise<boolean>;
            providerKeyExpiry: (provider: string, expires: Date | string | number, o?: {
                warnDays?: number;
                check?: string;
                app?: string;
            }) => Promise<boolean>;
            sendDigest: (rows?: string[]) => Promise<void>;
            announce: (o: {
                project?: string;
                severity?: Severity;
                status: string;
                label: string;
                means: string;
                todo?: string;
                who?: WatchWho;
                everyone?: string;
                place?: {
                    app?: string;
                    page?: string;
                    feature?: string;
                    code?: string;
                };
                how: [string, string][];
            }) => Promise<void>;
            say: (html: string, o?: {
                project?: string;
            }) => Promise<void>;
            followedUp: (who: WatchWho | WatchWho[]) => Promise<boolean>;
            notifyHandler: (sender: (job: {
                who: WatchWho;
                text: string;
                channel: "whatsapp" | "sms";
                app: string;
            }) => void | Promise<void>) => (request: Request) => Promise<Response>;
            flush: () => Promise<void>;
            providerStates: Map<string, ProviderState>;
            queue: {
                html: string;
                first: number;
                failures: number;
                thread?: number;
                project?: string;
                markup?: unknown;
            }[];
            register: (o?: {
                url?: string;
            }) => Promise<boolean>;
        };
    };
};

export { type MonitorApp, type MonitorJob, type MonitorOptions, type MonitorStore, createMonitor, vercelMonitor };
