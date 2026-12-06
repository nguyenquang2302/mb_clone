import moment from "moment";
import type { PaymentTransaction } from "../../payments/transaction";

const accountPattern = /^\d{6,19}$/;
const referencePattern = /^[!-~]{1,64}$/;
const amountPattern = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/;

function bankDate(row: Record<string, unknown>): string | null {
    if (typeof row.PostingDate !== "string" || typeof row.PostingTime !== "string" ||
        !/^\d{6}$/.test(row.PostingTime)) return null;

    const time = row.PostingTime.replace(/^(\d{2})(\d{2})(\d{2})$/, "$1:$2:$3");
    const date = moment.parseZone(`${row.PostingDate}T${time}+07:00`, "YYYY-MM-DDTHH:mm:ssZ", true);
    return date.isValid() ? date.toISOString() : null;
}

function exportedDate(value: unknown): string | null {
    if (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return null;
    const date = moment.parseZone(value, moment.ISO_8601, true);
    return date.isValid() ? date.toISOString() : null;
}

export function normalizeVcbPayment(row: Record<string, unknown>, account?: string): PaymentTransaction | null {
    const exported = Object.hasOwn(row, "transaction_id") || Object.hasOwn(row, "gate");
    if (exported ? row.gate !== "VCBBANK" : row.CD !== "+") return null;
    if (row.curCode !== undefined && row.curCode !== "VND") return null;

    const recipient = exported ? row.account_receiver : row.account_receiver ?? row.accountNumber ?? account;
    if (typeof recipient !== "string" || !accountPattern.test(recipient) ||
        (account !== undefined && recipient !== account)) return null;

    const reference = exported ? row.transaction_id : row.Reference;
    if (typeof reference !== "string" || !referencePattern.test(reference) || !/[A-Za-z0-9]/.test(reference)) return null;
    const transactionId = exported ? reference : `vcbbank-${reference}`;
    if (!referencePattern.test(transactionId)) return null;

    const amount = exported ? row.amount : row.Amount;
    const amountVnd = typeof amount === "string" && amountPattern.test(amount)
        ? Number(amount.replaceAll(",", "")) : amount;
    if (typeof amountVnd !== "number" || !Number.isSafeInteger(amountVnd) || amountVnd <= 0) return null;

    const content = exported ? row.content : row.Description;
    if (typeof content !== "string" || content.length < 1 || content.length > 512) return null;
    const sourceDate = exported ? exportedDate(row.date) : bankDate(row);
    if (!sourceDate) return null;

    return { bank: "VCBBANK", transactionId, recipientAccount: recipient, amountVnd, content, sourceDate };
}
