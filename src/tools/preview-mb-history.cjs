const records = require("../history/records.cjs");

const example = [
    {
        transactionDate: "06/12/2026 10:30:00",
        accountNumber: "000000123456",
        refNo: "DEMO-001",
        creditAmount: "15000",
        transactionDesc: "Nạp ví mẫu",
    },
    {
        transactionDate: "06/12/2026 11:00:00",
        accountNumber: "000000123456",
        refNo: "DEMO-002",
        debitAmount: "5000",
        transactionDesc: "Thanh toán mẫu",
    },
];

/** @param {string} path */
function readHistory(path, vcb = false) {
    return records.readHistory(path, vcb ? ["payments", "transactions"] : undefined);
}

/** @param {readonly object[]} rows */
function printHistory(rows, heading = "Lịch sử MB từ file JSON") {
    records.printHistory(rows, heading);
}

module.exports = { readHistory, printHistory };

if (require.main === module) {
    try {
        const [path, extra] = process.argv.slice(2);
        if (extra !== undefined) throw new Error('Cách dùng: npm run preview:mb -- "đường dẫn file JSON"');
        if (path) printHistory(readHistory(path));
        else printHistory(example, "Lịch sử MB — dữ liệu mẫu");
    } catch (error) {
        console.error(error instanceof Error ? error.message : "Không xem được lịch sử MB.");
        process.exitCode = 1;
    }
}
