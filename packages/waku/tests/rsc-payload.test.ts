import { describe, expect, test, vi } from 'vitest';
import { bytesToStream, stringToStream } from '../src/lib/utils-isomorphic/stream.js';
import { injectRscPayload } from '../src/lib/utils-server/rsc-payload.js';

const encoder = new TextEncoder();

const sleep = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

const createSource = () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    stream,
    write: (text: string) => controller.enqueue(encoder.encode(text)),
    close: () => controller.close(),
    error: (error: unknown) => controller.error(error),
  };
};

const SHELL = '<html><body><p>shell</p>';
const CLOSING_TAGS = '</body></html>';

describe('injectRscPayload', () => {
  test('writes the payload of one task in one script after the HTML', async () => {
    const html = createSource();
    const rsc = createSource();
    const output = new Response(
      html.stream.pipeThrough(injectRscPayload(rsc.stream, undefined).transformStream),
    ).text();
    rsc.write('1:a ');
    await sleep();
    rsc.write('2:b ');
    html.write(SHELL);
    html.write(CLOSING_TAGS);
    html.close();
    rsc.close();
    expect(await output).toBe(`${SHELL}<script>__WAKU_PUSH__("1:a 2:b ")</script>${CLOSING_TAGS}`);
  });

  test('delivers a payload that ends after the HTML', async () => {
    const rsc = createSource();
    const output = new Response(
      stringToStream(SHELL + CLOSING_TAGS).pipeThrough(
        injectRscPayload(rsc.stream, undefined).transformStream,
      ),
    ).text();
    rsc.write('1:a');
    await sleep();
    rsc.write('2:b');
    await sleep();
    rsc.write('3:c');
    rsc.close();
    expect(await output).toBe(
      `${SHELL}<script>__WAKU_PUSH__("1:a")</script><script>__WAKU_PUSH__("2:b")</script><script>__WAKU_PUSH__("3:c")</script>${CLOSING_TAGS}`,
    );
  });

  test('keeps a page script that contains a closing body tag', async () => {
    const html = createSource();
    const content = `${SHELL}<script>"</body>"</script>`;
    const output = new Response(
      html.stream.pipeThrough(injectRscPayload(stringToStream('1:a'), undefined).transformStream),
    ).text();
    html.write(content);
    await sleep();
    html.write(`<p>more</p>${CLOSING_TAGS}`);
    html.close();
    expect(await output).toBe(
      `${content}<script>__WAKU_PUSH__("1:a")</script><p>more</p>${CLOSING_TAGS}`,
    );
  });

  test('keeps the HTML of one task together', async () => {
    const html = createSource();
    const rsc = createSource();
    const output = new Response(
      html.stream.pipeThrough(injectRscPayload(rsc.stream, undefined).transformStream),
    ).text();
    html.write(SHELL);
    await sleep();
    html.write('<p cla');
    rsc.write('1:a');
    html.write('ss="a">more</p></bo');
    html.write('dy></html>');
    html.close();
    rsc.close();
    expect(await output).toBe(
      `${SHELL}<p class="a">more</p><script>__WAKU_PUSH__("1:a")</script>${CLOSING_TAGS}`,
    );
  });

  test('adds the payload to HTML without a head or closing tags', async () => {
    const stream = stringToStream('<p>fragment</p>').pipeThrough(
      injectRscPayload(stringToStream('1:a'), undefined).transformStream,
    );
    expect(await new Response(stream).text()).toBe(
      '<p>fragment</p><script>__WAKU_PUSH__("1:a")</script>',
    );
  });

  test('escapes a payload that would end or extend its script', async () => {
    const payload = '1:"</script><!--<script>\\"\n';
    const stream = stringToStream('<p></p>').pipeThrough(
      injectRscPayload(stringToStream(payload), undefined).transformStream,
    );
    const html = await new Response(stream).text();
    const [, code] = html.match(/^<p><\/p><script>([^<]*)<\/script>$/)!;
    const push = vi.fn();
    new Function('__WAKU_PUSH__', code!)(push);
    expect(push).toHaveBeenCalledExactlyOnceWith(payload);
  });

  test('sets an escaped nonce on each script', async () => {
    const payload = new Uint8Array(0x8001).fill(0x61);
    const stream = stringToStream(SHELL).pipeThrough(
      injectRscPayload(bytesToStream(payload), 'a"&b').transformStream,
    );
    expect((await new Response(stream).text()).match(/<script[^>]*>/g)).toEqual([
      '<script nonce="a&quot;&amp;b">',
      '<script nonce="a&quot;&amp;b">',
    ]);
  });

  test('fails when the payload stream fails', async () => {
    const html = createSource();
    const rsc = createSource();
    const reader = html.stream
      .pipeThrough(injectRscPayload(rsc.stream, undefined).transformStream)
      .getReader();
    html.write(SHELL);
    expect((await reader.read()).done).toBe(false);
    rsc.error(new Error('payload failed'));
    await expect(reader.read()).rejects.toThrow('payload failed');
  });

  test('copies the payload without sharing its bytes', async () => {
    const { rscStreamCopy, transformStream } = injectRscPayload(stringToStream('1:a'), undefined);
    const { value } = await rscStreamCopy.getReader().read();
    expect(value).toEqual(encoder.encode('1:a'));
    value!.fill(0);
    const html = stringToStream('<p></p>').pipeThrough(transformStream);
    expect(await new Response(html).text()).toBe('<p></p><script>__WAKU_PUSH__("1:a")</script>');
  });

  test('reads the payload only when the HTML render does', async () => {
    const pull = vi.fn((c: ReadableStreamDefaultController<Uint8Array>) => c.close());
    const rscStream = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
    const { rscStreamCopy } = injectRscPayload(rscStream, undefined);
    await sleep();
    expect(pull).not.toHaveBeenCalled();
    expect((await rscStreamCopy.getReader().read()).done).toBe(true);
  });

  test('leaves reads of the copy pending when the client disconnects', async () => {
    const { rscStreamCopy, transformStream } = injectRscPayload(createSource().stream, undefined);
    const onSettled = vi.fn();
    void rscStreamCopy.getReader().read().then(onSettled, onSettled);
    await createSource().stream.pipeThrough(transformStream).cancel('client left');
    await sleep();
    // A rejection would reach promises that client components derive from their props.
    expect(onSettled).not.toHaveBeenCalled();
  });

  test('cancels the HTML at once when the payload is a branch of a tee', async () => {
    const [rscStream] = createSource().stream.tee();
    const cancel = vi.fn();
    const output = new ReadableStream<Uint8Array>({ cancel }).pipeThrough(
      injectRscPayload(rscStream, undefined).transformStream,
    );
    await output.cancel('client left');
    await sleep();
    expect(cancel).toHaveBeenCalledExactlyOnceWith('client left');
  });

  test('cancels the payload when the client disconnects after the HTML ends', async () => {
    const cancel = vi.fn();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const rscStream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
      cancel,
    });
    const reader = stringToStream(SHELL + CLOSING_TAGS)
      .pipeThrough(injectRscPayload(rscStream, undefined).transformStream)
      .getReader();
    await reader.read();
    const cancelled = reader.cancel();
    controller.enqueue(encoder.encode('1:a'));
    await cancelled;
    expect(cancel).toHaveBeenCalledOnce();
  });

  test.each(['before', 'after'])(
    'ignores chunks that arrive when the client has disconnected %s the HTML ends',
    async (when) => {
      const uncaught = vi.fn();
      process.on('uncaughtException', uncaught);
      try {
        const html = createSource();
        const rsc = createSource();
        const reader = html.stream
          .pipeThrough(injectRscPayload(rsc.stream, undefined).transformStream)
          .getReader();
        html.write(SHELL);
        if (when === 'after') {
          html.close();
        }
        rsc.write('1:a');
        await reader.read();
        rsc.write('2:b');
        const cancelled = reader.cancel();
        await sleep();
        await cancelled;
        await sleep();
      } finally {
        process.off('uncaughtException', uncaught);
      }
      expect(uncaught).not.toHaveBeenCalled();
    },
  );
});
