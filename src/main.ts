const [mode, ...args] = process.argv.slice(2);

if (mode === "--history") {
    void import("./tools/process-mb-history").then(({ runHistory }) =>
        runHistory(args, 'npx tsx src/main.ts --history "đường dẫn file JSON"'),
    );
} else {
    require("./mb-payment-worker");
}
