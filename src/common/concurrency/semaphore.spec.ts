import { Semaphore } from "./semaphore";

describe("Semaphore", () => {
  it("never exceeds the permit count concurrently", async () => {
    const sem = new Semaphore(3);
    let active = 0;
    let peak = 0;
    const task = () =>
      sem.run(async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
      });

    await Promise.all(Array.from({ length: 20 }, task));
    expect(peak).toBeLessThanOrEqual(3);
    expect(active).toBe(0);
  });

  it("releases permits to waiters in FIFO order", async () => {
    const sem = new Semaphore(1);
    const order: number[] = [];
    await sem.acquire(); // hold the only permit

    const waiters = [1, 2, 3].map((n) =>
      sem.acquire().then(() => order.push(n)),
    );
    sem.release(); // hands to waiter 1
    await Promise.resolve();
    sem.release(); // hands to waiter 2
    sem.release(); // hands to waiter 3
    await Promise.all(waiters);

    expect(order).toEqual([1, 2, 3]);
  });
});
