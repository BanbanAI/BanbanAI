import { Injectable } from "@nestjs/common";
import AsyncLock from "async-lock";

@Injectable()
export class DesignLockService {
  private readonly lock = new AsyncLock({ timeout: 60 * 1000 });

  withLock<T>(appId: string, handler: () => Promise<T>): Promise<T> {
    return this.lock.acquire(`nocode-design:${appId}`, handler);
  }
}
