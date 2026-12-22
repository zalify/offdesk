"""Build the offline Music head of YAMNet from Google's published HDF5 weights.

Only used to update the checked-in model. The editor build does not invoke Python.
Run with h5py and numpy installed, passing the path to yamnet.h5.
"""
import hashlib
import struct
import sys
from pathlib import Path

import h5py
import numpy as np

CHECKSUM = '13c3308955bbfaef262f175ac9c40e47b134573a93984f009220dd7cc12a1744'
MUSIC = 132  # /m/04rlf in yamnet_class_map.csv


def pack(file, weights, block, stride):
    name = f'{block}/{block}/'
    bn = weights[f'{block}/bn/{block}/bn']
    scale = 1.0 / np.sqrt(bn['moving_variance:0'][()] + 1e-4)
    offset = bn['beta:0'][()] - bn['moving_mean:0'][()] * scale
    depthwise = block.endswith('depthwise_conv')
    array = weights[name + ('depthwise_kernel:0' if depthwise else 'kernel:0')][()]
    # Each output channel gets its own symmetric scale. Flatten to [inputs or kernel positions, outputs].
    channels = len(scale)
    matrix = array.reshape((-1, channels)) * scale
    step = np.maximum(np.max(np.abs(matrix), axis=0), 1e-15) / 127
    kernel = np.clip(np.rint(matrix / step), -127, 127).astype('i1')
    file.write(struct.pack('<HHHH', array.shape[0], stride, array.shape[2], channels))
    file.write(step.astype('<f4').tobytes())
    file.write(offset.astype('<f4').tobytes())
    file.write(kernel.tobytes())


def main(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != CHECKSUM:
        raise ValueError('Check the version and integrity of yamnet.h5')
    with h5py.File(path) as weights, Path(__file__).with_name('music.bin').open('wb') as out:
        out.write(b'MUS1')
        pack(out, weights, 'layer1/conv', 2)
        for index in range(2, 15):
            pack(out, weights, f'layer{index}/depthwise_conv', 2 if index in (3, 5, 7, 13) else 1)
            pack(out, weights, f'layer{index}/pointwise_conv', 1)
        out.write(weights['logits/logits/kernel:0'][:, MUSIC].astype('<f4').tobytes())
        out.write(struct.pack('<f', weights['logits/logits/bias:0'][MUSIC]))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
