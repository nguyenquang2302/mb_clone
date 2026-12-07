// Fields read by VCB.ts, derived from payment-service VCB DTOs.
export interface VCBLoginDto {
  code: string;
  sessionId?: string;
  userInfo?: {
    cif: string;
    mobileId: string;
    clientId: string;
  };
}
export interface TransactionDto {
  transactions: Array<{
    Reference: string;
    CD: string;
    Amount: string;
    Description: string;
    PostingDate: string;
    PostingTime: string;
  }>;
}
