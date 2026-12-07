import { printHistory } from "../../history/records.cjs";
import { normalizeMbPayment } from "./payment";

export function printMbHistory(rows: readonly object[], heading = "Lịch sử MB từ file JSON"): void {
    printHistory(rows, heading);
}

export function* getMbCreditPayments(rows: readonly Record<string, unknown>[], accountFilter?: string) {
    for (const row of rows) {
        const accountNumber = typeof row.accountNumber === "string" ? row.accountNumber : "";
        if (accountFilter && accountFilter !== accountNumber) continue;
        const payment = normalizeMbPayment({
            accountNumber,
            transactionDate: typeof row.transactionDate === "string" ? row.transactionDate : null,
            creditAmount: row.creditAmount,
            transactionDesc: row.transactionDesc,
            refNo: row.refNo,
        });
        if (payment) yield payment;
    }
}
