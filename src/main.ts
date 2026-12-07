const [mode, ...args] = process.argv.slice(2);

if (mode === "--history") {
    void import("./history/process").then(({ runHistory }) =>
        runHistory(args, 'npx tsx src/main.ts --history "đường dẫn file JSON" [--gateway tên-gateway]'),
    );
} else {
    void import("./gateways").then(({ launchGateways }) => launchGateways());
}
