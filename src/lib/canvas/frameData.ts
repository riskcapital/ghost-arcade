// Raw frame payloads from the Spout/NDI receive commands.

export type RawFrameData = ArrayBuffer | ArrayBufferView;
export function asUint8FrameData(data: RawFrameData): Uint8Array {
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
}
