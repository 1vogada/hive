// The globals Hive's modules in src/ may use without importing them (tools/check.mjs): JavaScript's own, the
// browser's, and theme.js's window.HiveTheme. Any other name a module uses has to be imported from the module that
// declares it, or declared in the module itself; that is how check.mjs catches a typo or a missing import.
// A new browser API: add its name here (keep the list sorted within each group).

const JS = `AggregateError Array ArrayBuffer Atomics BigInt BigInt64Array BigUint64Array Boolean DataView Date
decodeURI decodeURIComponent encodeURI encodeURIComponent Error EvalError FinalizationRegistry Float32Array
Float64Array Function globalThis Infinity Int16Array Int32Array Int8Array Intl isFinite isNaN Iterator JSON Map Math
NaN Number Object parseFloat parseInt Promise Proxy RangeError ReferenceError Reflect RegExp Set SharedArrayBuffer
String Symbol SyntaxError TypeError Uint16Array Uint32Array Uint8Array Uint8ClampedArray undefined URIError WeakMap
WeakRef WeakSet`;

const BROWSER = `AbortController AbortSignal addEventListener atob Audio AudioBuffer AudioContext OfflineAudioContext Blob BroadcastChannel btoa
cancelAnimationFrame cancelIdleCallback clearInterval clearTimeout ClipboardItem CloseWatcher CompressionStream console createImageBitmap
crypto CSS CustomEvent DecompressionStream devicePixelRatio dispatchEvent document DOMException DOMParser Element
Event fetch File FileReader FormData getComputedStyle getSelection Headers history HTMLDialogElement HTMLElement HTMLInputElement HTMLMediaElement
HTMLTextAreaElement Image caches indexedDB innerHeight innerWidth IntersectionObserver isSecureContext KeyboardEvent
localStorage location matchMedia MediaRecorder MediaStream MessageChannel MouseEvent MutationObserver navigator Node NodeFilter
Notification OffscreenCanvas performance PointerEvent queueMicrotask removeEventListener Request
requestAnimationFrame requestIdleCallback ResizeObserver Response RTCRtpSender self sessionStorage setInterval setTimeout
structuredClone TextDecoder TextEncoder URL URLSearchParams visualViewport WebSocket window Worker`;

// theme.js runs first (a classic script in index.html's head) and leaves its functions on window.HiveTheme
const HIVE = `HiveTheme`;

export const GLOBALS = new Set([JS, BROWSER, HIVE].join(" ").split(/\s+/).filter(Boolean));

// The globals the MCP server's modules (mcp/hive-mcp.mjs, mcp/lib/) may use without importing them
// (tools/check-mcp.mjs): JavaScript's own and Node's. Node's modules (node:fs, …) are imported, never globals.
const NODE = `AbortController AbortSignal atob Blob btoa BroadcastChannel Buffer clearImmediate clearInterval clearTimeout
CompressionStream console crypto CustomEvent DecompressionStream DOMException Event EventTarget fetch File FormData
global Headers MessageChannel MessageEvent MessagePort navigator performance process queueMicrotask ReadableStream
Request Response setImmediate setInterval setTimeout structuredClone TextDecoder TextEncoder TransformStream URL
URLSearchParams WebAssembly WebSocket WritableStream`;

export const NODE_GLOBALS = new Set([JS, NODE].join(" ").split(/\s+/).filter(Boolean));
