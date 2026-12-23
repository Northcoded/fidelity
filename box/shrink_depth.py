"""Makes the depth network a quarter of the size: weights in 8 bits, unpacked again when it runs. Used while building the container."""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


def shrink(source, target):
    model = onnx.load(source)
    graph = model.graph
    keep, unpack = [], []
    for weights in graph.initializer:
        values = numpy_helper.to_array(weights)
        if values.dtype != np.float32 or values.ndim != 4 or values.size < 2000:
            keep.append(weights)
            continue
        scale = np.maximum(np.abs(values).reshape(len(values), -1).max(1), 1e-9).astype(np.float32).reshape(-1, 1, 1, 1) / 127
        small, name = np.clip(np.round(values / scale), -127, 127).astype(np.int8), weights.name
        keep += [numpy_helper.from_array(small, name + "_small"), numpy_helper.from_array(scale, name + "_scale")]
        unpack += [
            helper.make_node("Cast", [name + "_small"], [name + "_wide"], to=TensorProto.FLOAT),
            helper.make_node("Mul", [name + "_wide", name + "_scale"], [name]),
        ]
    weights = {w.name for w in graph.initializer}
    inputs, nodes = [i for i in graph.input if i.name not in weights], unpack + list(graph.node)
    del graph.initializer[:], graph.node[:], graph.input[:]
    graph.initializer.extend(keep)
    graph.node.extend(nodes)
    graph.input.extend(inputs)
    onnx.save(model, target)


if __name__ == "__main__":
    shrink(*sys.argv[1:3])
