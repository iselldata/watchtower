interface TopicIO {
    env: Record<string, string | undefined>;
    fetch: typeof fetch;
    ask: (question: string) => Promise<string>;
    print: (text: string) => void;
    readFile?: (path: string) => string | undefined;
}
declare function topicCommand(argv: string[], io: TopicIO): Promise<number>;

export { type TopicIO, topicCommand };
