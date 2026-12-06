import { runHistory } from "../../tools/process-history";

const usage = 'npm run worker:vcb -- "đường dẫn file JSON" [--gateway tên-gateway]';

void runHistory(process.argv.slice(2), usage, { name: "vcb_bank_1", bank: "VCBBANK" });
