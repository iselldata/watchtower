import { Entry } from './registry.js';

type Kind = "error" | "rejected" | "browser" | "slow";
interface WatchtowerOptions {
    token?: string;
    chatId?: string;
    app?: string;
    quietMs?: number;
    perMinute?: number;
    who?: () => WatchWho | undefined | Promise<WatchWho | undefined>;
    explain?: Explanation[];
    slowMs?: number;
    slowQuietMs?: number;
    retryMs?: number[];
    timeZone?: string;
    monitorUrl?: string;
    monitorKey?: string;
    healthUrl?: string;
    severity?: (info: {
        kind: Kind;
        where: string;
        message: string;
        status: WatchStatus;
    }) => Severity | undefined;
    quietHours?: {
        from: number;
        to: number;
    } | false;
    topicId?: number;
    topicSettleMs?: number;
    topicFor?: (project: string) => number | null | undefined | Promise<number | null | undefined>;
    recorder?: (event: WatchEvent) => void | AlertAnswer | Promise<void | AlertAnswer>;
    notifyUrl?: string;
    now?: () => number;
    fetch?: typeof fetch;
}
type Severity = "urgent" | "problem" | "note";
type WatchEvent = {
    type: "event";
    app: string;
    key: string;
    title: string;
    tell?: string;
    severity: Severity;
    kind: string;
    held: boolean;
    at: number;
    people: {
        id: string;
        who: WatchWho;
    }[];
} | {
    type: "alert";
    app: string;
    id: string;
    key: string;
    ids: string[];
    people: WatchWho[];
    at: number;
} | {
    type: "done";
    app: string;
    ids: string[];
    at: number;
};
interface AlertAnswer {
    muted?: boolean;
    repeats?: Record<string, number>;
}
type WatchWho = Record<string, string | undefined>;
type Who = WatchWho;
type WatchExtra = Record<string, unknown> & {
    who?: WatchWho;
    affected?: WatchWho[];
    severity?: Severity;
    tell?: string;
    where?: WatchPlace | string;
};
interface WatchPlace {
    App?: string;
    Page?: string;
    Feature?: string;
    Code?: string;
}
type WatchStatus = "stuck" | "trouble" | "blip" | "info";
type ProviderState = "ok" | "warning" | "problem";
interface Explanation {
    match: RegExp;
    means: string;
    status?: WatchStatus;
    severity?: Severity;
    tell?: string;
    todo?: string;
}
declare const KNOWN: Explanation[];
interface Issue {
    path: (string | number)[];
    message: string;
}
declare const cut: (text: unknown, max: number) => string;
declare const esc: (text: string) => string;
declare function reach(label: string, value: string): string | undefined;
declare const whoLines: (who: WatchWho) => string[];
declare const LEVEL: Record<WatchStatus, string>;
declare function parseDuration(value: unknown, fallback: number): number;
declare function formatDuration(ms: number): string;
declare function clock(ms: number, timeZone?: string, now?: number): string;
declare const SEVERITY_LABEL: Record<Severity, string>;
declare function folded(top: string[], details: string[], stack?: unknown): string;
declare function fit(rows: string[], stack?: unknown, max?: number): string;
declare function createWatchtower(options?: WatchtowerOptions): {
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
declare const reportError: (where: string, error: unknown, extra?: WatchExtra) => void;
declare const reportRejected: (where: string, issues: Issue[]) => void;
declare const reportBrowserError: (body: unknown, userAgent: string | null) => void;
declare const handleBrowserErrorReport: (request: Request) => Promise<Response>;
declare const handleErrorReportTest: (request: Request) => Promise<Response>;
declare const onRequestError: (error: unknown, request: {
    path: string;
    method: string;
}, context: {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
}) => void;
declare const watchConsole: () => void;
declare const setWho: (fn: WatchtowerOptions["who"]) => void;
declare const reportSlow: (route: string, ms: number, extra?: {
    who?: WatchWho;
    affected?: WatchWho[];
    page?: string;
    limitMs?: number;
    where?: WatchPlace;
    severity?: Severity;
}) => void;
declare const timed: <T>(route: string, fn: () => T | Promise<T>, extra?: Parameters<(route: string, ms: number, extra?: {
    who?: WatchWho;
    affected?: WatchWho[];
    page?: string;
    limitMs?: number;
    where?: WatchPlace;
    severity?: Severity;
}) => void>[2]) => Promise<T>;
declare const timedHandler: <A extends unknown[], R>(route: string, handler: (...args: A) => R | Promise<R>, extra?: Parameters<(route: string, ms: number, extra?: {
    who?: WatchWho;
    affected?: WatchWho[];
    page?: string;
    limitMs?: number;
    where?: WatchPlace;
    severity?: Severity;
}) => void>[2]) => (...args: A) => Promise<R>;
declare const healthCheck: (checks?: Record<string, () => unknown>, o?: {
    timeoutMs?: number;
}) => (_request?: Request) => Promise<Response>;
declare const checkIn: (job: string, o?: {
    every?: string | number;
    grace?: string | number;
}) => Promise<boolean>;
declare const reportProvider: (provider: string, check: string, state: ProviderState, detail?: string, o?: {
    app?: string;
}) => Promise<boolean>;
declare const providerBalance: (provider: string, balance: number, o: {
    min: number;
    unit?: string;
    check?: string;
    app?: string;
}) => Promise<boolean>;
declare const providerSender: (provider: string, approved: boolean, o?: {
    sender?: string;
    check?: string;
    app?: string;
}) => Promise<boolean>;
declare const providerKeyExpiry: (provider: string, expires: Date | string | number, o?: {
    warnDays?: number;
    check?: string;
    app?: string;
}) => Promise<boolean>;
declare const sendDigest: (rows?: string[]) => Promise<void>;
declare const register: (o?: {
    url?: string;
}) => Promise<boolean>;
declare const followedUp: (who: WatchWho | WatchWho[]) => Promise<boolean>;
declare const notifyHandler: (sender: (job: {
    who: WatchWho;
    text: string;
    channel: "whatsapp" | "sms";
    app: string;
}) => void | Promise<void>) => (request: Request) => Promise<Response>;

export { type AlertAnswer, type Explanation, type Issue, KNOWN, type Kind, LEVEL, type ProviderState, SEVERITY_LABEL, type Severity, type WatchEvent, type WatchExtra, type WatchPlace, type WatchStatus, type WatchWho, type WatchtowerOptions, type Who, checkIn, clock, createWatchtower, cut, esc, fit, folded, followedUp, formatDuration, handleBrowserErrorReport, handleErrorReportTest, healthCheck, notifyHandler, onRequestError, parseDuration, providerBalance, providerKeyExpiry, providerSender, reach, register, reportBrowserError, reportError, reportProvider, reportRejected, reportSlow, sendDigest, setWho, timed, timedHandler, watchConsole, whoLines };
