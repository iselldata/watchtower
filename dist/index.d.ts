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
    fetch?: typeof fetch;
}
type WatchWho = Record<string, string | undefined>;
type Who = WatchWho;
type WatchExtra = Record<string, unknown> & {
    who?: WatchWho;
    affected?: WatchWho[];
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
    todo?: string;
}
declare const KNOWN: Explanation[];
interface Issue {
    path: (string | number)[];
    message: string;
}
declare const LEVEL: Record<WatchStatus, string>;
declare function parseDuration(value: unknown, fallback: number): number;
declare function formatDuration(ms: number): string;
declare function clock(ms: number, timeZone?: string, now?: number): string;
declare function createWatchtower(options?: WatchtowerOptions): {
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
    }) => void;
    timed: <T>(route: string, fn: () => T | Promise<T>, extra?: Parameters<(route: string, ms: number, extra?: {
        who?: WatchWho;
        affected?: WatchWho[];
        page?: string;
        limitMs?: number;
        where?: WatchPlace;
    }) => void>[2]) => Promise<T>;
    timedHandler: <A extends unknown[], R>(route: string, handler: (...args: A) => R | Promise<R>, extra?: Parameters<(route: string, ms: number, extra?: {
        who?: WatchWho;
        affected?: WatchWho[];
        page?: string;
        limitMs?: number;
        where?: WatchPlace;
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
    flush: () => Promise<void>;
    providerStates: Map<string, ProviderState>;
    queue: {
        html: string;
        first: number;
        failures: number;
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
}) => void;
declare const timed: <T>(route: string, fn: () => T | Promise<T>, extra?: Parameters<(route: string, ms: number, extra?: {
    who?: WatchWho;
    affected?: WatchWho[];
    page?: string;
    limitMs?: number;
    where?: WatchPlace;
}) => void>[2]) => Promise<T>;
declare const timedHandler: <A extends unknown[], R>(route: string, handler: (...args: A) => R | Promise<R>, extra?: Parameters<(route: string, ms: number, extra?: {
    who?: WatchWho;
    affected?: WatchWho[];
    page?: string;
    limitMs?: number;
    where?: WatchPlace;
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

export { type Explanation, type Issue, KNOWN, type Kind, LEVEL, type ProviderState, type WatchExtra, type WatchPlace, type WatchStatus, type WatchWho, type WatchtowerOptions, type Who, checkIn, clock, createWatchtower, formatDuration, handleBrowserErrorReport, handleErrorReportTest, healthCheck, onRequestError, parseDuration, providerBalance, providerKeyExpiry, providerSender, register, reportBrowserError, reportError, reportProvider, reportRejected, reportSlow, sendDigest, setWho, timed, timedHandler, watchConsole };
