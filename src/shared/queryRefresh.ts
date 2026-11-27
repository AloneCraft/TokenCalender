type Request<T> = {
  read: () => Promise<T>;
  version: number;
  publish: (value: T) => void;
  fail: (error: unknown) => void;
};

/** 同じ表示条件なら完了した結果を使い、更新が重なったら最後の1回にまとめる。 */
export class QueryRefresh<T> {
  private latest: Request<T> | null = null;
  private running = false;

  update(request: Request<T>): void {
    this.latest = request;
    if (!this.running) void this.run(request);
  }

  clear(): void {
    this.latest = null;
  }

  private async run(request: Request<T>): Promise<void> {
    this.running = true;
    try {
      const result = await request.read();
      if (this.latest?.read === request.read) this.latest.publish(result);
    } catch (error) {
      if (this.latest?.read === request.read) this.latest.fail(error);
    } finally {
      this.running = false;
      const next = this.latest;
      if (next && (next.read !== request.read || next.version !== request.version)) void this.run(next);
    }
  }
}
