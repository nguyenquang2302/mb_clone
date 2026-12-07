import axiosFactory from 'axios';
import moment from 'moment-timezone';
import { HttpsProxyAgent } from 'https-proxy-agent';

export { moment, HttpsProxyAgent };
export const axios = axiosFactory.create({ timeout: 60000 });
axios.interceptors.request.use(config => {
  if (!config.signal) config.signal = AbortSignal.timeout(60000);
  return config;
});

export enum GateType {
  VCBBANK = 'VCBBANK',
}
export interface Payment {
  transaction_id: string;
  content: string;
  amount: number;
  date: Date;
  gate: GateType;
  account_receiver: string;
}
export interface VcbConfig {
  login_id: string;
  password: string;
  account: string;
  device_id: string;
  get_transaction_day_limit: number;
  get_transaction_count_limit: number;
}
export interface ProxyConfig {
  schema: string;
  ip: string;
  port: number | string;
  username?: string;
  password?: string;
}
export interface CaptchaSolver {
  solveCaptcha(base64: string): Promise<string>;
}
// Explicit injection only. No NestJS, background cron, webhook or auto-start.
export abstract class Gate {
  constructor(
    protected readonly config: VcbConfig,
    protected readonly captchaSolver: CaptchaSolver,
    protected readonly proxy: ProxyConfig | null = null,
  ) {}
  abstract getHistory(): Promise<Payment[]>;
}
