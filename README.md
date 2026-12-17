# LogicGate Studio

![LogicGate Studio: classical, quantum and hybrid circuits in your browser](docs/images/cover.png)

A browser tool for building **classical logic circuits**, **quantum circuits**, and **hybrid** circuits that mix both, with live WebGL2 visualisations.

### ▶ [Try it live](https://lpizziniacofortinet.github.io/logicgate/)

No build step and no dependencies: plain HTML, CSS and ES modules. Runs in any modern browser with WebGL2.

![Quantum teleportation with live Bloch spheres](docs/images/hero.png)

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/state-city.png" alt="GHZ state shown as a 3D state city"><br><sub><b>State city</b>: 3D amplitudes of a GHZ state; the inspector shows the CNOT unitary.</sub></td>
    <td width="50%"><img src="docs/images/hybrid-deutsch.png" alt="Deutsch algorithm with classical switches driving quantum gates"><br><sub><b>Hybrid circuits</b>: switches drive classically conditioned gates (Deutsch algorithm).</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/noise.png" alt="Noise settings and shot histogram with exact predictions"><br><sub><b>Noise models</b>: depolarizing, T1 damping and readout error; the histogram compares shots with the exact prediction.</sub></td>
    <td width="50%"><img src="docs/images/logic-analyzer.png" alt="4-bit ripple counter in the 3D logic analyzer"><br><sub><b>Logic analyzer</b>: a 4-bit ripple counter traced in 3D.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/truth-table.png" alt="Full adder with truth table and boolean expression"><br><sub><b>Truth tables &amp; expressions</b>: full adder, with the boolean expression for Cout.</sub></td>
    <td width="50%"></td>
  </tr>
</table>

## Run it locally

ES modules need to be served over HTTP (opening `index.html` as a `file://` URL will not work):

```bash
cd logicgate
python3 -m http.server 8000
# open http://localhost:8000
```

## Tests

The simulator has a dependency-free test suite (state-vector and density-matrix maths, noise, and every built-in example):

- **In the browser:** start the server above and open <http://localhost:8000/tests/>.
- **In Node 22+:** `node tests/run.mjs` (exits non-zero on failure).

## What you can do

- **Classical parts:** switch, push button, clock, LED, hex display, AND / OR / NOT / NAND / NOR / XOR / XNOR (2–8 inputs), buffer, D flip-flop, 2:1 MUX.
- **Quantum parts:** qubit (|0⟩ |1⟩ |+⟩ |−⟩ |+i⟩ |−i⟩), H, X, Y, Z, S, S†, T, T†, √X, Rx/Ry/Rz/P(θ), CNOT, CZ, SWAP, Toffoli, controlled-H, CRx/CRy/CRz, CPhase, Fredkin (CSWAP), Reset, and Measure in the Z, X or Y basis. Up to 16 qubits.
- **Hybrid circuits:** a *Measure* node outputs a classical bit, and any quantum gate can be made **classically conditioned (c-if)**, so switches and logic can drive quantum gates.
- **Wires are typed:** `●` classical bits (fan-out allowed) and `◆` qubits (one destination only, because of the no-cloning theorem).
- **Inspector:** properties, boolean expression of any LED or gate, unitary matrix of 1- and 2-qubit gates, measurement probabilities.
- **Simulation settings** (toolbar → *Simulation*, saved with the circuit):
  - *Classical timing*: **Ideal** (zero delay) or **Gate delay**, where every gate takes one tick so glitches, hazards and ripple show up in the logic analyzer.
  - *Quantum noise*: depolarizing error (1-qubit and multi-qubit gates), amplitude damping (T1) and readout error, with Ideal / Mild / Heavy presets.
- Undo/redo, autosave to localStorage, save/open as JSON, 12 built-in examples (adders, latch, counter, edge detector, Bell/GHZ, noisy Bell pair, teleportation, Deutsch, quantum RNG…).

## Visualisations (bottom dock)

| Tab | What it shows |
|---|---|
| **Bloch spheres** (WebGL2) | One sphere per qubit from its reduced density matrix. A shrinking arrow means the qubit is entangled. |
| **State city** (WebGL2, instanced) | One 3D bar per basis state: height = probability, colour = phase (neutral for noisy, mixed states, which have no single phase). |
| **Logic analyzer** (WebGL2) | Scrolling 3D waveforms of switches, clocks, LEDs, flip-flops and measurements. |
| Truth table | All input combinations of the switches → LEDs. |
| Shots | Histogram of 1024 repeated runs of every Measure node, with the exact predicted distribution (dashed) when it can be computed. |

"Before collapse" shows the state with measurements ignored (to see entanglement); "After measurement" shows the state of the current shot.

## Shortcuts

`Space` run/pause · `.` step · `Q` new shot · `Del` delete · `Ctrl+D` duplicate · `Ctrl+Z` / `Ctrl+Shift+Z` undo/redo · `Ctrl+S` save · `F` fit · double-click the canvas for quick add.

## Code map

```
index.html          layout + icon sprite
css/style.css       theme
js/main.js          app state, palette, inspector, dock, main loop
js/editor.js        SVG node editor (pan/zoom, drag, wiring)
js/gates.js         component registry: ports, behaviour, SVG look
js/sim.js           hybrid simulator (classical relaxation + quantum pass, shots, truth table)
js/quantum.js       state-vector simulator (up to 16 qubits) + exact density matrix (up to 8)
js/examples.js      built-in circuits
js/gl/engine.js     tiny WebGL2 engine (shaders, meshes, orbit camera)
js/gl/views.js      Bloch, State city, Logic analyzer views
tests/              test harness, quantum + simulator tests (tests/index.html, tests/run.mjs)
docs/images/        screenshots and cover (cover source: docs/cover.html)
```

### Simulation model

- In *Ideal* timing, classical gates are evaluated with in-place (Gauss–Seidel) relaxation until stable, so feedback circuits such as latches work. Flip-flops hold their outputs while the logic settles and then check for a rising edge on the settled inputs, so a value that only exists mid-relaxation never clocks them. Circuits that never settle (e.g. a ring of NOT gates) show an "oscillating" badge. In *Gate delay* timing, all gates update together once per tick from the previous outputs.
- Quantum nodes are applied in topological order along the qubit wires (ties broken left → right). Qubits are numbered top to bottom on the canvas (q0 = highest).
- **Noise.** Each shot is one random *quantum trajectory*: after every gate, each of its qubits may get a random X/Y/Z error and an amplitude-damping step; measured bits may be flipped by readout error.
  The "Before collapse" views and the exact prediction use a **density-matrix** simulation (stored as a 2n-qubit vector, so the same kernels apply), which is exact up to 8 qubits. From 9 to 16 qubits the views average 8–64 trajectories instead.
- The exact prediction is shown when every measurement is terminal, in the Z basis, and no classically-conditioned gate feeds back into the quantum part.
- Measurements sample with a stored random number per node, so the circuit stays stable until you press **Shot**. The classical ↔ quantum loop is re-run until measurement outputs stop changing, which lets c-if gates depend on earlier measurements.

## License

[MIT](LICENSE)
