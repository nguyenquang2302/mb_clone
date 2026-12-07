// Transaction-only DTO from payment-service-master. Login DTO intentionally omitted.
export interface TransactionDto {
  mid: string;
  code: string;
  des: string;
  clientIp: string;
  transactions: VCBTransaction[];
  nextIndex: string;
}

export interface VCBTransaction {
  tranDate: string;
  curCode: string;
  TransactionDate: string;
  Reference: string;
  CD: string;
  Amount: string;
  Description: string;
  PCTime: string;
  DorCCode: string;
  EffDate: string;
  PostingDate: string;
  PostingTime: string;
  Remark: string;
  SeqNo: string;
  TnxCode: string;
  Teller: string;
}
