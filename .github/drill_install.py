"""For drill.sh: installs the release the way a Pi's updater does, only without services."""
import sys

sys.path.insert(0, "pi")
import fidelity  # noqa: E402

fidelity.STATE.mkdir(parents=True)
(fidelity.STATE / "native.json").write_text('{"depth": false}')
fidelity.server_answers = lambda *_: True
fidelity.update()
assert fidelity.best(), "There is nothing to put on the TV"
