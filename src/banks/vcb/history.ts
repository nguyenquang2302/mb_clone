import type { PaymentTransaction } from "../../payments/transaction";
import { printHistory, readHistory } from "../../history/records.cjs";
import { VCB } from "./VCB";

export function getTransactionsHistory(path: string, accountNumber?: string): PaymentTransaction[] {
    return new VCB(accountNumber).getHistory(readHistory(path, ["payments", "transactions"]));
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
