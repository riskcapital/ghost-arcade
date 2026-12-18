# Read AIST++ keypoints3d .pkl files with a restricted unpickler (numpy arrays only)
# and write keypoints3d_optim as raw float32 (N*17*3) plus a small JSON header.
# Usage: python3 -I scripts/dancer/aist_keypoints_to_f32.py <dir of .pkl> <out dir>
# (the .pkl files are untrusted downloads: only numpy array classes may load).
import sys, pickle, json, os
import numpy as np
ALLOWED = {('numpy.core.multiarray', '_reconstruct'), ('numpy._core.multiarray', '_reconstruct'),
           ('numpy', 'ndarray'), ('numpy', 'dtype'), ('numpy.core.multiarray', 'scalar'), ('numpy._core.multiarray', 'scalar')}
class Safe(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) in ALLOWED:
            return super().find_class(module, name)
        raise pickle.UnpicklingError(f'blocked {module}.{name}')
src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)
for f in sorted(os.listdir(src)):
    if not f.endswith('.pkl'): continue
    with open(os.path.join(src, f), 'rb') as fh:
        d = Safe(fh).load()
    k = np.asarray(d.get('keypoints3d_optim', d['keypoints3d']), dtype=np.float32)
    base = f[:-4]
    k.tofile(os.path.join(dst, base + '.f32'))
    json.dump({'shape': list(k.shape), 'keys': sorted(d.keys())}, open(os.path.join(dst, base + '.json'), 'w'))
    print(base, k.shape, float(np.nanmin(k)), float(np.nanmax(k)))
