import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import {
  POTABLE_MAINS,
  SEWER_CONDUITS,
  type SewerTwinNode,
} from "./sewerTwinData";

interface SewerNetwork3DProps {
  nodes: SewerTwinNode[];
  selectedId: string;
  onSelectNode: (id: string) => void;
}

interface ProjectedLabel {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

export function SewerNetwork3D({
  nodes,
  selectedId,
  onSelectNode,
}: SewerNetwork3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const selectedIdRef = useRef(selectedId);
  const flowSpeedRef = useRef(1);
  const onSelectRef = useRef(onSelectNode);

  const [flowSpeed, setFlowSpeed] = useState<0.5 | 1 | 2>(1);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [nodeLabels, setNodeLabels] = useState<ProjectedLabel[]>([]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    flowSpeedRef.current = flowSpeed;
  }, [flowSpeed]);

  useEffect(() => {
    onSelectRef.current = onSelectNode;
  }, [onSelectNode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 460;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0d1624");
    scene.fog = new THREE.FogExp2("#0d1624", 0.042);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(5.4, 5.8, 7.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minDistance = 4.2;
    controls.maxDistance = 16;
    controls.target.set(0, 0.25, 0.2);

    // Subtle lighting
    const ambient = new THREE.AmbientLight("#cbd5e1", 0.9);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight("#e2e8f0", 1.15);
    keyLight.position.set(6, 10, 6);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight("#38bdf8", 0.55);
    rimLight.position.set(-6, 4, -5);
    scene.add(rimLight);

    // Perspective datum grid
    const grid = new THREE.GridHelper(16, 22, 0x1e3048, 0x152236);
    grid.position.y = -0.35;
    scene.add(grid);

    // Build node lookup
    const nodeMap = new Map<string, SewerTwinNode>();
    nodes.forEach((n) => nodeMap.set(n.id, n));

    // Potable mains (thin pale lines above the sewer conduits)
    const potableMat = new THREE.LineBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.34,
    });
    POTABLE_MAINS.forEach((pathPts) => {
      const points = pathPts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const geo = new THREE.BufferGeometry().setFromPoints(points);
      const line = new THREE.Line(geo, potableMat);
      scene.add(line);
    });

    // Steel sewer conduits + animated flow particles
    interface FlowParticle {
      mesh: THREE.Mesh;
      from: THREE.Vector3;
      to: THREE.Vector3;
      progress: number;
      speed: number;
    }

    const conduitMat = new THREE.MeshStandardMaterial({
      color: 0x3b4f6b,
      metalness: 0.55,
      roughness: 0.45,
      transparent: true,
      opacity: 0.78,
    });

    const particleGeo = new THREE.SphereGeometry(0.055, 10, 10);
    const particleMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.95,
    });

    const flowParticles: FlowParticle[] = [];

    SEWER_CONDUITS.forEach(({ from, to }) => {
      const a = nodeMap.get(from);
      const b = nodeMap.get(to);
      if (!a || !b) return;

      const start = new THREE.Vector3(...a.position);
      const end = new THREE.Vector3(...b.position);
      const dir = new THREE.Vector3().subVectors(end, start);
      const len = dir.length();

      const pipeGeo = new THREE.CylinderGeometry(0.06, 0.06, len, 12);
      const pipe = new THREE.Mesh(pipeGeo, conduitMat);
      pipe.position.copy(start).addScaledVector(dir, 0.5);
      pipe.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.clone().normalize(),
      );
      scene.add(pipe);

      // 3 evenly spaced particles per conduit
      for (let i = 0; i < 3; i += 1) {
        const mesh = new THREE.Mesh(particleGeo, particleMat);
        scene.add(mesh);
        flowParticles.push({
          mesh,
          from: start,
          to: end,
          progress: i / 3,
          speed: 0.24 + (a.flowMps * 0.08),
        });
      }
    });

    // Manholes & Lift Stations
    const interactiveMeshes: THREE.Object3D[] = [];
    const nodeVisuals = new Map<
      string,
      {
        ring: THREE.Mesh;
        ringMat: THREE.MeshBasicMaterial;
        bodyMat: THREE.MeshStandardMaterial;
        anchor: THREE.Vector3;
      }
    >();

    nodes.forEach((node) => {
      const group = new THREE.Group();
      const [nx, ny, nz] = node.position;
      group.position.set(nx, ny, nz);

      const isReview = node.state === "REVIEW";
      const isElevated = node.state === "ELEVATED";
      const baseColor = isReview ? 0x38bdf8 : isElevated ? 0x60a5fa : 0x64748b;

      const bodyMat = new THREE.MeshStandardMaterial({
        color: node.type === "Lift station" ? 0x475569 : 0x334155,
        metalness: 0.45,
        roughness: 0.35,
        transparent: true,
        opacity: 0.92,
      });

      let hitTarget: THREE.Mesh;

      if (node.type === "Lift station") {
        const boxGeo = new THREE.BoxGeometry(0.56, 0.62, 0.56);
        const box = new THREE.Mesh(boxGeo, bodyMat);
        box.position.y = 0.24;
        box.userData = { nodeId: node.id };
        group.add(box);
        hitTarget = box;

        const edges = new THREE.EdgesGeometry(boxGeo);
        const wire = new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55 }),
        );
        wire.position.copy(box.position);
        group.add(wire);
      } else {
        const shaftHeight = 0.72 + (node.depthM - 4.0) * 0.18;
        const shaftGeo = new THREE.CylinderGeometry(0.14, 0.14, shaftHeight, 18);
        const shaft = new THREE.Mesh(shaftGeo, bodyMat);
        shaft.position.y = shaftHeight * 0.5 - 0.12;
        shaft.userData = { nodeId: node.id };
        group.add(shaft);
        hitTarget = shaft;

        // Top cap disc
        const capGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.04, 18);
        const cap = new THREE.Mesh(
          capGeo,
          new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.6 }),
        );
        cap.position.y = shaftHeight - 0.12;
        group.add(cap);
      }

      // Glowing base ring
      const ringGeo = new THREE.RingGeometry(0.24, 0.32, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -0.05;
      group.add(ring);

      interactiveMeshes.push(hitTarget);
      scene.add(group);

      nodeVisuals.set(node.id, {
        ring,
        ringMat,
        bodyMat,
        anchor: new THREE.Vector3(nx, ny + 0.68, nz),
      });
    });

    // Raycasting for hover & click
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveMeshes, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.nodeId as string;
        setHoveredId(hitId);
        renderer.domElement.style.cursor = "pointer";
      } else {
        setHoveredId(null);
        renderer.domElement.style.cursor = "grab";
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(
        e.clientX - pointerDownPos.x,
        e.clientY - pointerDownPos.y,
      );
      if (dist > 5) return; // was a drag

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactiveMeshes, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.nodeId as string;
        onSelectRef.current(hitId);
      }
    };

    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);

    // Resize observer
    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // Animation loop
    let animId = 0;
    const clock = new THREE.Clock();
    const tempVec = new THREE.Vector3();

    const animate = () => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;
      const speedMult = flowSpeedRef.current;

      // Update flowing sewage particles
      for (const p of flowParticles) {
        p.progress = (p.progress + dt * p.speed * speedMult) % 1;
        p.mesh.position.lerpVectors(p.from, p.to, p.progress);
      }

      // Highlight selected node ring with smooth pulse
      const activeId = selectedIdRef.current;
      const cw = container.clientWidth || width;
      const ch = container.clientHeight || height;
      const nextLabels: ProjectedLabel[] = [];

      nodeVisuals.forEach((vis, id) => {
        const isSelected = id === activeId;
        if (isSelected) {
          const pulse = 1 + Math.sin(elapsed * 3.2) * 0.14;
          vis.ring.scale.set(pulse * 1.25, pulse * 1.25, 1);
          vis.ringMat.color.setHex(0x38bdf8);
          vis.ringMat.opacity = 0.95;
          vis.bodyMat.emissive.setHex(0x0284c7);
          vis.bodyMat.emissiveIntensity = 0.55;
        } else {
          vis.ring.scale.set(1, 1, 1);
          vis.ringMat.color.setHex(0x475569);
          vis.ringMat.opacity = 0.65;
          vis.bodyMat.emissive.setHex(0x000000);
          vis.bodyMat.emissiveIntensity = 0;
        }

        // Project 3D anchor to 2D screen space
        tempVec.copy(vis.anchor).project(camera);
        const visible = tempVec.z < 1;
        const x = (tempVec.x * 0.5 + 0.5) * cw;
        const y = (-tempVec.y * 0.5 + 0.5) * ch;

        if (isSelected && visible) {
          setTooltipPos({ x, y });
        }

        if (id === "MH-108" || id === "MH-104" || id === "LS-04") {
          nextLabels.push({ id, x, y: y + 36, visible });
        }
      });

      setNodeLabels(nextLabels);
      controls.update();
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [nodes]);

  const activeNode =
    nodes.find((n) => n.id === (hoveredId ?? selectedId)) ?? nodes[0];

  return (
    <div className="twin-viewport" ref={containerRef}>
      <div className="flow-control" role="group" aria-label="Flow animation speed">
        <span className="flow-control__label">Flow</span>
        {([0.5, 1, 2] as const).map((speed) => (
          <button
            key={speed}
            type="button"
            className={`flow-control__btn ${
              flowSpeed === speed ? "flow-control__btn--active" : ""
            }`}
            onClick={() => setFlowSpeed(speed)}
          >
            {speed}x
          </button>
        ))}
      </div>

      {nodeLabels.map(
        (lbl) =>
          lbl.visible &&
          lbl.id !== activeNode?.id && (
            <div
              key={lbl.id}
              style={{
                position: "absolute",
                left: lbl.x,
                top: lbl.y,
                transform: "translate(-50%, 0)",
                fontFamily: "var(--font-mono)",
                fontSize: "0.66rem",
                color: "rgba(226, 232, 240, 0.72)",
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              {lbl.id}
            </div>
          ),
      )}

      {activeNode && tooltipPos && (
        <div
          className="twin-tooltip"
          style={{
            left: Math.min(Math.max(tooltipPos.x, 90), 580),
            top: Math.min(Math.max(tooltipPos.y, 65), 390),
          }}
        >
          <strong>{activeNode.id}</strong>
          <span>
            {activeNode.headM.toFixed(2)} m · {activeNode.flowMps.toFixed(2)} m/s
          </span>
        </div>
      )}

      <div className="twin-hint">Drag to orbit · Scroll to zoom · Click node to inspect</div>
    </div>
  );
}
