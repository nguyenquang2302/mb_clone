import { launchGateways } from "./gateways";
if (process.argv.length > 2) {
    console.error("Cấu hình gateway trong banks.yml; không truyền tham số cho worker.");
    process.exitCode = 1;
} else {
    launchGateways("VCBBANK");
}
