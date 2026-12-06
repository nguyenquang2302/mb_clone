const [mode, ...args] = process.argv.slice(2);

if (mode === "--history") {
    void import("./tools/process-history").then(({ runHistory }) =>
        runHistory(args, 'npx tsx src/main.ts --history "đường dẫn file JSON" [--gateway tên-gateway]'),
    );
} else {
    require("./mb-payment-worker");
}
