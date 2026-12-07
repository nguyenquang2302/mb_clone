const [mode, ...args] = process.argv.slice(2);

if (mode === "--history") {
    void import("./history/process").then(({ runHistory }) =>
        runHistory(args, 'npx tsx src/main.ts --history "đường dẫn file JSON" [--gateway tên-gateway]'),
    ).catch(() => { console.error("Không khởi động được chế độ lịch sử."); process.exitCode = 1; });
} else if (mode === "--check-config" && args.length === 0) {
    void import("./gateways").then(({ checkGateways }) => checkGateways())
        .catch(() => { console.error("Không kiểm tra được cấu hình."); process.exitCode = 1; });
} else if (mode === undefined) {
    void import("./gateways").then(({ launchGateways }) => launchGateways())
        .catch(() => { console.error("Không khởi động được bộ điều phối."); process.exitCode = 1; });
} else {
    console.error("Tham số không hợp lệ. Dùng --check-config hoặc --history.");
    process.exitCode = 1;
}
