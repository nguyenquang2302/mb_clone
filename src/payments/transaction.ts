export interface PaymentTransaction {
    bank: "MBBANK";
    transactionId: string;
    recipientAccount: string;
    amountVnd: number;
    content: string;
    sourceDate: string | null;
}
