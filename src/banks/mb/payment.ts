import type { PaymentTransaction } from "../../payments/transaction";

export interface MbTransaction {
    accountNumber: string;
    transactionDate?: string | null;
    creditAmount?: unknown;
    debitAmount?: unknown;
    transactionDesc?: unknown;
    refNo?: unknown;
}

export function normalizeMbPayment(tx: MbTransaction): PaymentTransaction | null {
    const amountVnd = typeof tx.creditAmount === "number" || typeof tx.creditAmount === "string"
        ? Number(tx.creditAmount) : 0;
    if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0 || amountVnd > 1_000_000_000) return null;

    const transactionId = String(tx.refNo ?? "").trim();
    if (!/^[!-~]{1,64}$/.test(transactionId) || !/[A-Za-z0-9]/.test(transactionId)) {
        console.warn("⚠️ Mã giao dịch thiếu hoặc không hợp lệ; cần đối soát thủ công.");
        return null;
    }

    const content = String(tx.transactionDesc ?? "");
    if (!/^[0-9]{6,19}$/.test(tx.accountNumber) || content.length < 1 || content.length > 512) {
        console.warn("⚠️ Tài khoản nhận hoặc nội dung không hợp lệ; cần đối soát thủ công.");
        return null;
    }

    return {
        bank: "MBBANK",
        transactionId,
        recipientAccount: tx.accountNumber,
        amountVnd,
        content,
        sourceDate: tx.transactionDate ?? null,
    };
}
