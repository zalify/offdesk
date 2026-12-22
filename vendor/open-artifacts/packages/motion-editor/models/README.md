# Music detection

`music.bin` is a modified, single-output version of Google's [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)
under the [Apache 2.0 license](https://www.kaggle.com/models/google/yamnet). See [LICENSE](../../../LICENSE) and [NOTICE](../../../NOTICE).
The editor loads it from its own server when it has an audible video to check. Audio stays on the device.

To regenerate the file, download [yamnet.h5](https://storage.googleapis.com/audioset/yamnet.h5) and run
`python3 pack.py /path/to/yamnet.h5` here in an environment with NumPy and h5py. The converter verifies the
download, folds batch normalization into each kernel and bias, and stores signed eight-bit kernels with float
scales per output channel. It keeps only the classifier for `/m/04rlf` (Music) and uses full precision for
the final dot product. The model estimates how much of a clip contains music. It cannot identify a recording,
its owner or its license.
