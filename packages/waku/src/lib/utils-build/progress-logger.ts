export function createProgressLogger() {
  const showProgress = process.stdout.isTTY && !process.env.CI;
  let count = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const UPDATE_INTERVAL_MS = 100;

  const update = (message: string) => {
    count++;
    if (timer) {
      return;
    }
    timer = setTimeout(() => (timer = null), UPDATE_INTERVAL_MS);
    if (showProgress) {
      process.stdout.clearLine(0);
      process.stdout.cursorTo(0);
      process.stdout.write(`(${count}) ${message}`);
    }
  };

  const done = () => {
    if (showProgress) {
      process.stdout.clearLine(0);
      process.stdout.cursorTo(0);
    }
  };

  const getCount = () => count;

  return { update, done, getCount };
}
