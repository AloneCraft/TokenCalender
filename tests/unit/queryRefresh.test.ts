import { expect, it, vi } from 'vitest';
import { QueryRefresh } from '../../src/shared/queryRefresh.ts';

it('publishes the completed snapshot during continuous refreshes and only runs the newest follow-up', async () => {
  const pending: ((value: number) => void)[] = [];
  const read = vi.fn(() => new Promise<number>((resolve) => pending.push(resolve)));
  const publish = vi.fn();
  const queue = new QueryRefresh<number>();
  const run = (version: number) => queue.update({ read, version, publish, fail: vi.fn() });
  run(0);
  run(1);
  run(2);
  expect(read).toHaveBeenCalledTimes(1);
  pending[0]!(10);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(10));
  expect(read).toHaveBeenCalledTimes(2);
  pending[1]!(20);
  await vi.waitFor(() => expect(publish).toHaveBeenLastCalledWith(20));
  expect(read).toHaveBeenCalledTimes(2);
});

it('discards a result for superseded filters and recovers after a failed request', async () => {
  let resolveOld!: (v: number) => void;
  const old = () => new Promise<number>((resolve) => { resolveOld = resolve; });
  const read = vi.fn<() => Promise<number>>().mockRejectedValueOnce(new Error('failed')).mockResolvedValue(42);
  const publish = vi.fn();
  const fail = vi.fn();
  const queue = new QueryRefresh<number>();
  queue.update({ read: old, version: 0, publish, fail });
  queue.clear();
  queue.update({ read, version: 0, publish, fail });
  resolveOld(1);
  await vi.waitFor(() => expect(fail).toHaveBeenCalledWith(expect.any(Error)));
  expect(publish).not.toHaveBeenCalled();
  queue.update({ read, version: 1, publish, fail });
  await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(42));
});
