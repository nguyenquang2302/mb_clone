export type PaymentBank = "MBBANK" | "VCBBANK";

export interface PaymentTransaction {
    bank: PaymentBank;
    transactionId: string;
    recipientAccount: string;
    amountVnd: number;
    content: string;
    sourceDate: string | null;
}
