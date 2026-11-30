export type CaptureCapabilities = { lidar: boolean; dualCamera: boolean; platform: string; /** Device memory, from app 1.2. */ memoryGB?: number; cores?: number; /** Model identifier, Ghost Arcade Pro only (iPad8,1). */ machine?: string };
export type SavedScan = { id: string; name: string; points: number; bytes: number; created: string; mode: string; url: string; thumbnail: string; file?: string; preset?: string; voxelMm?: number; sizeM?: [number, number, number]; cropped?: boolean };
export type CameraShot = { name: string; url: string };
type CaptureBridge = { getPlatform?:()=>string; nativePromise?:(plugin:string,method:string,args:Record<string,unknown>)=>Promise<unknown>; convertFileSrc?:(url:string)=>string };
function bridge():CaptureBridge|undefined { return (window as unknown as {Capacitor?:CaptureBridge}).Capacitor; }
export function captureFileURL(url:string):string { return bridge()?.convertFileSrc?.(url) ?? url; }
async function call<T>(method:string,args:Record<string,unknown>={}):Promise<T> {
 const cap=bridge();
 if(cap?.getPlatform?.()!=='ios'||!cap.nativePromise)throw new Error('Native capture tools require the installed iPhone or iPad app.');
 return cap.nativePromise('StudioCapture',method,args) as Promise<T>;
}
export async function captureCapabilities():Promise<CaptureCapabilities> {
 const platform=bridge()?.getPlatform?.()??'web';
 if(platform!=='ios')return {lidar:false,dualCamera:false,platform};
 return call<CaptureCapabilities>('capabilities');
}
/** iPhone: let the app turn sideways while mapping (true) or bring it back upright (false). No-op elsewhere. */
let rotationBase=false,rotationHolds=0;
async function applyRotation():Promise<void>{
 if(bridge()?.getPlatform?.()!=='ios')return;
 try{await call('mappingRotation',{allow:rotationBase||rotationHolds>0});}catch{/* an older native shell without it stays upright */}
}
export async function allowMappingRotation(allow:boolean):Promise<void>{rotationBase=allow;await applyRotation();}
/** Lets the phone turn sideways while a screen needs it (the auto-map camera: a projection is wide), whatever the tab says; call the result to let go. */
export function holdMappingRotation():()=>void{
 rotationHolds++;void applyRotation();
 let held=true;
 return()=>{if(!held)return;held=false;rotationHolds=Math.max(0,rotationHolds-1);void applyRotation();};
}
export const listScans=()=>call<{scans:SavedScan[]}>('listScans');
export const openScanner=(mode:'scan'|'live')=>call<void>('openScanner',{mode});
export const openDualCamera=()=>call<{shots:CameraShot[]}>('openDualCamera');
export const shareScan=(id:string)=>call<void>('shareScan',{id});
export const deleteScan=(id:string)=>call<void>('deleteScan',{id});
/** The saved PLY of a scan, read from app storage, for sending it to a paired desktop. */
export async function readScanBytes(scan:SavedScan):Promise<Uint8Array>{const response=await fetch(captureFileURL(scan.url));if(!response.ok)throw new Error('Could not read the scan file.');return new Uint8Array(await response.arrayBuffer());}

export const captureCalibrationReference=()=>call<import('./calibration').Reference>('calibrationReference');

export async function shareCalibrationPreparation(json:string):Promise<boolean>{
 if(bridge()?.getPlatform?.()!=='ios')return false;
 await call('shareCalibrationPreparation',{json});return true;
}

export async function shareInteractiveScene(json:string){if(bridge()?.getPlatform?.()!=='ios')return false;await call('shareInteractiveScene',{json});return true;}
