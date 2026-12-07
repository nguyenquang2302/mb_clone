import { runHistory } from "../history/process";

export { prepareHistory, processHistory, runHistory, type HistoryJob } from "../history/process";

if (require.main === module) {
    void runHistory(process.argv.slice(2), 'npm run process:mb -- "đường dẫn file JSON" [--gateway tên-gateway]');
}
