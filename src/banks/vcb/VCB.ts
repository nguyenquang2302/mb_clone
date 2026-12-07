import type { PaymentTransaction } from "../../payments/transaction";
import { normalizeVcbPayment } from "./payment";

// Offline transaction adapter: no authentication, network access or side effects.
export class VCB {
    constructor(private readonly account?: string) {}

    getHistory(rows: readonly Record<string, unknown>[]): PaymentTransaction[] {
        if (!this.account && rows.some(row => row.CD === "+" &&
            row.account_receiver == null && row.accountNumber == null &&
            !Object.hasOwn(row, "gate"))) {
            throw new Error("File VCB gốc cần số tài khoản nhận. Cấu hình accountEnv của gateway VCB.");
        }
        const payments: PaymentTransaction[] = [];
        for (const row of rows) {
            const payment = normalizeVcbPayment(row, this.account);
            if (payment) payments.push(payment);
        }
        return payments;
    }
}
