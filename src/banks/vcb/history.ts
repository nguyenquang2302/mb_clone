import type { PaymentTransaction } from "../../payments/transaction";
import { printHistory, readHistory } from "../../history/records.cjs";
import { normalizeVcbPayment } from "./payment";

export function getTransactionsHistory(path: string, accountNumber?: string): PaymentTransaction[] {
    return normalizeVcbHistory(readHistory(path, ["payments", "transactions"]), accountNumber);
}

export function printVcbHistory(transactions: readonly PaymentTransaction[]): void {
    const table = transactions.map(payment => ({
        accountNumber: payment.recipientAccount,
        transactionDate: payment.sourceDate && new Date(payment.sourceDate).toLocaleString("vi-VN", {
            timeZone: "Asia/Ho_Chi_Minh",
        }),
        creditAmount: payment.amountVnd,
        transactionDesc: payment.content,
        refNo: payment.transactionId,
    }));
    printHistory(table, "Giao dịch tiền vào VCB từ file JSON");
}

export function normalizeVcbHistory(rows: readonly Record<string, unknown>[], accountNumber?: string): PaymentTransaction[] {
    if (!accountNumber && rows.some(row => row.CD === "+" && row.account_receiver == null &&
        row.accountNumber == null && !Object.hasOwn(row, "gate"))) {
        throw new Error("File VCB gốc cần số tài khoản nhận. Cấu hình accountEnv của gateway VCB.");
    }
    const result: PaymentTransaction[] = [];
    for (const row of rows) {
        const payment = normalizeVcbPayment(row, accountNumber);
        if (payment) result.push(payment);
    }
    return result;
}
