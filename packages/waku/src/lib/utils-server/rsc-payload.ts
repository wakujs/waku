import { bytesToBase64 } from '../utils-isomorphic/base64-web.js';
import { concatUint8Array } from '../utils-isomorphic/stream.js';

const MAX_SCRIPT_PAYLOAD_BYTES = 0x8000;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const CLOSING_TAGS = encoder.encode('</body></html>');

const endsWithClosingTags = (html: Uint8Array) => {
  const start = html.byteLength - CLOSING_TAGS.byteLength;
  return CLOSING_TAGS.every((byte, i) => html[start + i] === byte);
};

const isContinuationByte = (byte: number | undefined) =>
  byte !== undefined && (byte & 0xc0) === 0x80;

const splitPayload = (payload: Uint8Array) => {
  const parts: Uint8Array[] = [];
  let start = 0;
  while (start < payload.byteLength) {
    const limit = start + MAX_SCRIPT_PAYLOAD_BYTES;
    let end = limit;
    while (end > limit - 3 && isContinuationByte(payload[end])) {
      end--;
    }
    parts.push(payload.subarray(start, end));
    start = end;
  }
  return parts;
};

const createPushCode = (payload: Uint8Array) => {
  let text: string;
  try {
    text = decoder.decode(payload);
  } catch {
    return `__WAKU_PUSH__("${bytesToBase64(payload)}",true)`;
  }
  return `__WAKU_PUSH__(${JSON.stringify(text).replaceAll('<', '\\x3c')})`;
};

const escapeAttribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

export function injectRscPayload(
  rscStream: ReadableStream<Uint8Array>,
  nonce: string | undefined,
): {
  rscStreamCopy: ReadableStream<Uint8Array>;
  injectIntoHtml: (htmlStream: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>;
} {
  const rscReader = rscStream.getReader();
  const openingScriptTag = nonce ? `<script nonce="${escapeAttribute(nonce)}">` : '<script>';
  const htmlChunks: Uint8Array[] = [];
  const rscChunks: Uint8Array[] = [];
  let controller: TransformStreamDefaultController<Uint8Array>;
  let rscCopyController: ReadableStreamDefaultController<Uint8Array>;
  let rscStreamFinished: Promise<void> | undefined;
  let htmlStarted = false;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closingTagsHeld = false;

  const cancelRscStream = (reason?: unknown) => {
    cancelled = true;
    void rscReader.cancel(reason).catch(() => {});
  };

  const enqueue = (bytes: Uint8Array) => {
    try {
      controller.enqueue(bytes);
    } catch {
      // The client disconnected, or a source stream failed.
      cancelRscStream();
    }
  };

  const flushChunks = () => {
    clearTimeout(timer);
    timer = undefined;
    let html = concatUint8Array(htmlChunks.splice(0));
    if (endsWithClosingTags(html)) {
      html = html.subarray(0, -CLOSING_TAGS.byteLength);
      closingTagsHeld = true;
    }
    const scripts = splitPayload(concatUint8Array(rscChunks.splice(0)))
      .map((payload) => `${openingScriptTag}${createPushCode(payload)}</script>`)
      .join('');
    enqueue(concatUint8Array([html, encoder.encode(scripts)]));
  };

  // React enqueues the HTML of one flush in a single task, and only its end is safe for a script.
  const scheduleFlush = () => {
    timer ??= setTimeout(flushChunks);
  };

  const readRscStream = async () => {
    while (true) {
      const { value, done } = await rscReader.read();
      if (cancelled) {
        return;
      }
      if (done) {
        rscCopyController.close();
        return;
      }
      rscCopyController.enqueue(value.slice());
      rscChunks.push(value);
      if (htmlStarted) {
        scheduleFlush();
      }
    }
  };

  const readRscStreamOnce = () => {
    rscStreamFinished ??= readRscStream().catch((error) => {
      rscCopyController.error(error);
      controller.error(error);
    });
  };

  const rscStreamCopy = new ReadableStream<Uint8Array>(
    {
      start(c) {
        rscCopyController = c;
      },
      pull: readRscStreamOnce,
    },
    { highWaterMark: 0 },
  );
  const transformStream = new TransformStream<Uint8Array, Uint8Array>({
    start(c) {
      controller = c;
    },
    transform(chunk) {
      htmlStarted = true;
      htmlChunks.push(chunk);
      scheduleFlush();
      readRscStreamOnce();
    },
    // @ts-expect-error TypeScript's DOM types lack this callback
    cancel: cancelRscStream,
  });
  const injectIntoHtml = (htmlStream: ReadableStream<Uint8Array>) => {
    // The transformer's cancel is called only while the writable side is open.
    htmlStream
      .pipeTo(transformStream.writable, { preventClose: true })
      .then(async () => {
        await rscStreamFinished;
        flushChunks();
        if (closingTagsHeld) {
          enqueue(CLOSING_TAGS);
        }
        controller.terminate();
      })
      .catch((error) => controller.error(error));
    return transformStream.readable;
  };
  return { rscStreamCopy, injectIntoHtml };
}
