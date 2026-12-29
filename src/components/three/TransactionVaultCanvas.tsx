import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { computeHeroScrollPhases } from './transactionVaultMath';

interface TransactionVaultCanvasProps {
  scrollProgress: number;
  pointerOffset: { x: number; y: number };
  reducedMotion: boolean;
  scrollProgressRef?: React.MutableRefObject<number>;
  pointerOffsetRef?: React.MutableRefObject<{ x: number; y: number }>;
  wakeRenderRef?: React.MutableRefObject<(() => void) | null>;
}

const _targetVec = new THREE.Vector3();

function createBrushedMetalMaps(
  size = 256,
  streakCount = 900
): { bumpMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (bCtx && rCtx) {
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = '#909090';
    rCtx.fillRect(0, 0, size, size);

    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < streakCount; i++) {
      const y = rand() * size;
      const x = rand() * size;
      const len = 32 + rand() * 140;
      const tone = Math.floor(105 + rand() * 50);
      const alpha = 0.08 + rand() * 0.14;
      bCtx.strokeStyle = `rgba(${tone},${tone},${tone},${alpha})`;
      bCtx.lineWidth = 0.75 + rand() * 1.1;
      bCtx.beginPath();
      bCtx.moveTo(x, y);
      bCtx.lineTo(x + len, y + (rand() - 0.5) * 0.4);
      bCtx.stroke();

      const rTone = Math.floor(95 + rand() * 95);
      rCtx.strokeStyle = `rgba(${rTone},${rTone},${rTone},${alpha * 1.1})`;
      rCtx.lineWidth = 0.85;
      rCtx.beginPath();
      rCtx.moveTo(x, y);
      rCtx.lineTo(x + len, y);
      rCtx.stroke();
    }

    // Subtle machined hairline coordinate ticks on plate perimeter
    bCtx.strokeStyle = 'rgba(210,210,210,0.22)';
    bCtx.lineWidth = 1;
    for (let g = 24; g < size; g += 32) {
      bCtx.beginPath();
      bCtx.moveTo(12, g);
      bCtx.lineTo(size - 12, g);
      bCtx.stroke();
    }
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);

  return { bumpMap, roughnessMap };
}

function createRadialContactTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
    grad.addColorStop(0, 'rgba(9, 9, 11, 0.36)');
    grad.addColorStop(0.55, 'rgba(9, 9, 11, 0.14)');
    grad.addColorStop(1, 'rgba(9, 9, 11, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoundedFrameGeometry(
  outerW: number,
  outerH: number,
  innerW: number,
  innerH: number,
  depth: number,
  radius: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const hw = outerW / 2;
  const hh = outerH / 2;
  shape.moveTo(-hw + radius, -hh);
  shape.lineTo(hw - radius, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + radius);
  shape.lineTo(hw, hh - radius);
  shape.quadraticCurveTo(hw, hh, hw - radius, hh);
  shape.lineTo(-hw + radius, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - radius);
  shape.lineTo(-hw, -hh + radius);
  shape.quadraticCurveTo(-hw, -hh, -hw + radius, -hh);

  const hole = new THREE.Path();
  const ihw = innerW / 2;
  const ihh = innerH / 2;
  const ir = Math.max(0.06, radius * 0.55);
  hole.moveTo(-ihw + ir, -ihh);
  hole.lineTo(-ihw, -ihh + ir);
  hole.lineTo(-ihw, ihh - ir);
  hole.lineTo(-ihw + ir, ihh);
  hole.lineTo(ihw - ir, ihh);
  hole.lineTo(ihw, ihh - ir);
  hole.lineTo(ihw, -ihh + ir);
  hole.lineTo(ihw - ir, -ihh);
  hole.closePath();
  shape.holes.push(hole);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 16,
  });
  geom.center();
  return geom;
}

function createChamferedPlateGeometry(
  width: number,
  height: number,
  depth: number,
  chamfer: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const hw = width / 2;
  const hh = height / 2;
  shape.moveTo(-hw + chamfer, -hh);
  shape.lineTo(hw - chamfer, -hh);
  shape.lineTo(hw, -hh + chamfer);
  shape.lineTo(hw, hh - chamfer);
  shape.lineTo(hw - chamfer, hh);
  shape.lineTo(-hw + chamfer, hh);
  shape.lineTo(-hw, hh - chamfer);
  shape.lineTo(-hw, -hh + chamfer);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geom.center();
  return geom;
}

export const TransactionVaultCanvas: React.FC<TransactionVaultCanvasProps> = ({
  scrollProgress,
  pointerOffset,
  reducedMotion,
  scrollProgressRef: externalScrollRef,
  pointerOffsetRef: externalPointerRef,
  wakeRenderRef: externalWakeRef,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const internalScrollRef = useRef(scrollProgress);
  const internalPointerRef = useRef(pointerOffset);
  const scrollTargetRef = externalScrollRef ?? internalScrollRef;
  const pointerTargetRef = externalPointerRef ?? internalPointerRef;
  const reducedMotionRef = useRef(reducedMotion);
  const internalWakeRef = useRef<(() => void) | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  if (!externalScrollRef) {
    internalScrollRef.current = scrollProgress;
  }
  if (!externalPointerRef) {
    internalPointerRef.current = pointerOffset;
  }
  reducedMotionRef.current = reducedMotion;

  useEffect(() => {
    internalWakeRef.current?.();
  }, [scrollProgress, pointerOffset.x, pointerOffset.y, reducedMotion]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!probeGl) {
      setWebglUnavailable(true);
      return;
    }

    const debugExt = probeGl.getExtension('WEBGL_debug_renderer_info');
    const rendererParam = debugExt ? debugExt.UNMASKED_RENDERER_WEBGL : probeGl.RENDERER;
    const gpuName = String(probeGl.getParameter(rendererParam) || '');
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuName);
    probeGl.getExtension('WEBGL_lose_context')?.loseContext();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.setAttribute('data-testid', 'proofly-steel-vault-canvas');

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 1.2;
    pmremGenerator.dispose();

    const width = container.clientWidth || 1000;
    const height = container.clientHeight || 700;
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 45);
    camera.position.set(0, 0.25, 7.6);
    renderer.setSize(width, height, false);

    // 3-Point Monochrome Studio HDRI Steel Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xf4f4f5, 0x18181b, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.35);
    keyLight.position.set(4.5, 5.5, 5.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 18;
      keyLight.shadow.camera.left = -4;
      keyLight.shadow.camera.right = 4;
      keyLight.shadow.camera.top = 4;
      keyLight.shadow.camera.bottom = -4;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xe4e4e7, 1.85);
    rimLight.position.set(-5.0, 2.2, -3.5);
    scene.add(rimLight);

    const crimsonRimLight = new THREE.DirectionalLight(0xbe123c, 1.05);
    crimsonRimLight.position.set(-4.2, 3.0, 2.6);
    scene.add(crimsonRimLight);

    const violetRimLight = new THREE.DirectionalLight(0x7c3aed, 0.9);
    violetRimLight.position.set(4.4, -2.6, -2.2);
    scene.add(violetRimLight);

    const underFillLight = new THREE.DirectionalLight(0xd4d4d8, 0.65);
    underFillLight.position.set(0.5, -4.0, 3.0);
    scene.add(underFillLight);

    const { bumpMap, roughnessMap } = createBrushedMetalMaps();
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    bumpMap.anisotropy = maxAniso;
    roughnessMap.anisotropy = maxAniso;

    // Materials with calibrated metalness & >= 0.25 roughness variation across adjacent faces
    // Contrasting machined steels + 10% crimson / 5% violet alloy signatures
    const brushedTitaniumMat = new THREE.MeshPhysicalMaterial({
      color: 0xa1a1aa,
      metalness: 0.92,
      roughness: 0.26,
      anisotropy: 0.85,
      anisotropyRotation: 0.15,
      bumpMap,
      bumpScale: 0.007,
      roughnessMap,
    });

    const milledGunmetalMat = new THREE.MeshPhysicalMaterial({
      color: 0x27272a,
      metalness: 0.86,
      roughness: 0.52,
      anisotropy: 0.6,
      bumpMap,
      bumpScale: 0.008,
    });

    const polishedChromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xd4d4d8,
      metalness: 0.97,
      roughness: 0.13,
      clearcoat: 0.65,
      clearcoatRoughness: 0.08,
    });

    const satinPewterMat = new THREE.MeshPhysicalMaterial({
      color: 0x52525b,
      metalness: 0.89,
      roughness: 0.36,
      anisotropy: 0.72,
      bumpMap,
      bumpScale: 0.006,
    });

    const obsidianCarbonMat = new THREE.MeshPhysicalMaterial({
      color: 0x18181b,
      metalness: 0.68,
      roughness: 0.62,
      bumpMap,
      bumpScale: 0.004,
    });

    const crimsonAlloyMat = new THREE.MeshPhysicalMaterial({
      color: 0x881337,
      metalness: 0.86,
      roughness: 0.34,
      clearcoat: 0.5,
      clearcoatRoughness: 0.14,
      bumpMap,
      bumpScale: 0.004,
    });

    const violetAlloyMat = new THREE.MeshPhysicalMaterial({
      color: 0x4c1d95,
      metalness: 0.9,
      roughness: 0.24,
      clearcoat: 0.55,
      clearcoatRoughness: 0.12,
    });

    const vaultRoot = new THREE.Group();
    scene.add(vaultRoot);

    // 1. Primary Silhouette: Outer Machined Steel Ledger Chassis
    const outerFrameGeom = createRoundedFrameGeometry(2.65, 3.25, 1.85, 2.45, 0.22, 0.14);
    const outerFrameGroup = new THREE.Group();
    const outerFrameMesh = new THREE.Mesh(outerFrameGeom, milledGunmetalMat);
    outerFrameMesh.castShadow = !isSoftwareGl;
    outerFrameMesh.receiveShadow = !isSoftwareGl;
    outerFrameGroup.add(outerFrameMesh);

    // Spine Flange on Left Side of Chassis
    const spineGeom = createChamferedPlateGeometry(0.32, 3.05, 0.34, 0.05);
    const spineMesh = new THREE.Mesh(spineGeom, satinPewterMat);
    spineMesh.position.set(-1.32, 0, 0);
    outerFrameGroup.add(spineMesh);
    vaultRoot.add(outerFrameGroup);

    // 2. Invoice Ledger Plate (Left-Upper Separating Slab)
    const invoiceGroup = new THREE.Group();
    const invoiceGeom = createChamferedPlateGeometry(1.52, 1.92, 0.09, 0.08);
    const invoiceMesh = new THREE.Mesh(invoiceGeom, brushedTitaniumMat);
    invoiceMesh.position.set(0, 0.18, 0.18);
    invoiceMesh.castShadow = !isSoftwareGl;
    invoiceGroup.add(invoiceMesh);

    // Engraved Header Bar on Invoice Plate
    const barGeom = createChamferedPlateGeometry(1.02, 0.12, 0.04, 0.015);
    const barMesh = new THREE.Mesh(barGeom, obsidianCarbonMat);
    barMesh.position.set(-0.12, 0.78, 0.25);
    invoiceGroup.add(barMesh);
    vaultRoot.add(invoiceGroup);

    // 3. Payment Settlement Seal Ring (Turned Precision Lathe Rim)
    const paymentGroup = new THREE.Group();
    const ringProfile = [
      new THREE.Vector2(0.56, -0.06),
      new THREE.Vector2(0.76, -0.06),
      new THREE.Vector2(0.82, 0),
      new THREE.Vector2(0.76, 0.06),
      new THREE.Vector2(0.56, 0.06),
      new THREE.Vector2(0.52, 0.02),
      new THREE.Vector2(0.52, -0.02),
      new THREE.Vector2(0.56, -0.06),
    ];
    const paymentRingGeom = new THREE.LatheGeometry(ringProfile, 48);
    paymentRingGeom.rotateX(Math.PI / 2);
    const paymentRingMesh = new THREE.Mesh(paymentRingGeom, polishedChromeMat);
    paymentRingMesh.position.set(0.18, 0.05, 0.34);
    paymentGroup.add(paymentRingMesh);

    // Precision Notch Collar Inside Seal Ring
    const innerCollarGeom = new THREE.TorusGeometry(0.46, 0.032, 16, 48);
    const innerCollarMesh = new THREE.Mesh(innerCollarGeom, milledGunmetalMat);
    innerCollarMesh.position.set(0.18, 0.05, 0.34);
    paymentGroup.add(innerCollarMesh);
    vaultRoot.add(paymentGroup);

    // 4. Courier Transit Blade (Lower-Right Chamfered Steel Manifest)
    const courierGroup = new THREE.Group();
    const courierGeom = createChamferedPlateGeometry(1.62, 0.72, 0.1, 0.12);
    const courierMesh = new THREE.Mesh(courierGeom, satinPewterMat);
    courierMesh.position.set(0.12, -0.68, 0.05);
    courierGroup.add(courierMesh);

    const courierLockGeom = createChamferedPlateGeometry(0.36, 0.36, 0.13, 0.04);
    const courierLockMesh = new THREE.Mesh(courierLockGeom, crimsonAlloyMat);
    courierLockMesh.position.set(0.56, -0.68, 0.07);
    courierGroup.add(courierLockMesh);
    vaultRoot.add(courierGroup);

    // 5. Customer Thread / Communication Backplate
    const commsGroup = new THREE.Group();
    const commsGeom = createChamferedPlateGeometry(1.44, 1.56, 0.08, 0.06);
    const commsMesh = new THREE.Mesh(commsGeom, obsidianCarbonMat);
    commsMesh.position.set(-0.08, -0.15, -0.22);
    commsGroup.add(commsMesh);
    vaultRoot.add(commsGroup);

    // 6. Central SHA-256 Verification Core (Faceted Chrome Octahedral Core + Twilight Violet Collar)
    const coreGroup = new THREE.Group();
    const coreGeom = new THREE.OctahedronGeometry(0.36, 0);
    const coreMesh = new THREE.Mesh(coreGeom, polishedChromeMat);
    coreGroup.add(coreMesh);

    const coreBezelGeom = new THREE.TorusGeometry(0.41, 0.024, 12, 36);
    const coreBezelMesh = new THREE.Mesh(coreBezelGeom, violetAlloyMat);
    coreBezelMesh.rotation.x = Math.PI / 3;
    coreGroup.add(coreBezelMesh);
    vaultRoot.add(coreGroup);

    // 7. Four Corner Guide Dowels (CAD Alignment Pins)
    const dowelGroup = new THREE.Group();
    const dowelGeom = new THREE.CylinderGeometry(0.032, 0.032, 0.72, 16);
    dowelGeom.rotateX(Math.PI / 2);
    const dowelOffsets: [number, number][] = [
      [-1.08, 1.38],
      [1.08, 1.38],
      [-1.08, -1.38],
      [1.08, -1.38],
    ];
    const dowelMeshes: THREE.Mesh[] = [];
    for (const [dx, dy] of dowelOffsets) {
      const dowel = new THREE.Mesh(dowelGeom, polishedChromeMat);
      dowel.position.set(dx, dy, 0);
      dowelGroup.add(dowel);
      dowelMeshes.push(dowel);
    }
    vaultRoot.add(dowelGroup);

    // 8. Grounded Radial Contact Shadow Plane
    const contactTex = createRadialContactTexture();
    const contactGeom = new THREE.PlaneGeometry(4.4, 4.4);
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.34,
    });
    const contactMesh = new THREE.Mesh(contactGeom, contactMat);
    contactMesh.rotation.x = -Math.PI / 2;
    contactMesh.position.set(0, -2.05, 0);
    scene.add(contactMesh);

    let disposed = false;
    let frameId = 0;
    let timeoutId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTimestamp = performance.now();

    let smoothedScroll = scrollTargetRef.current;
    let smoothedPointerX = pointerTargetRef.current.x;
    let smoothedPointerY = pointerTargetRef.current.y;

    const updateLayoutPosition = () => {
      const w = container.clientWidth || 1000;
      const h = container.clientHeight || 700;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);

      // Keep the 3D sculpture asymmetrically positioned to the right-center on desktop
      // so the monumental headline on the left edge extends cleanly behind the steel edges.
      if (w >= 1024) {
        vaultRoot.position.set(1.38, -0.06, 0);
        vaultRoot.scale.setScalar(0.98);
        contactMesh.position.set(1.38, -2.18, 0);
      } else if (w >= 640) {
        vaultRoot.position.set(0.45, -0.12, 0);
        vaultRoot.scale.setScalar(0.84);
        contactMesh.position.set(0.45, -1.9, 0);
      } else {
        vaultRoot.position.set(0, 0.05, 0);
        vaultRoot.scale.setScalar(0.76);
        contactMesh.position.set(0, -1.55, 0);
      }
    };

    const applyTransformState = (scrollVal: number, ptrX: number, ptrY: number) => {
      const phases = computeHeroScrollPhases(scrollVal);

      vaultRoot.rotation.x = phases.assemblyRotationX + ptrY * 0.14;
      vaultRoot.rotation.y = phases.assemblyRotationY + ptrX * 0.22;

      outerFrameGroup.position.set(
        phases.parts.outerFrame.x,
        phases.parts.outerFrame.y,
        phases.parts.outerFrame.z
      );
      outerFrameGroup.rotation.set(
        phases.parts.outerFrame.rx,
        phases.parts.outerFrame.ry,
        phases.parts.outerFrame.rz
      );

      invoiceGroup.position.set(
        phases.parts.invoicePlate.x,
        phases.parts.invoicePlate.y,
        phases.parts.invoicePlate.z
      );
      invoiceGroup.rotation.set(
        phases.parts.invoicePlate.rx,
        phases.parts.invoicePlate.ry,
        phases.parts.invoicePlate.rz
      );

      paymentGroup.position.set(
        phases.parts.paymentRing.x,
        phases.parts.paymentRing.y,
        phases.parts.paymentRing.z
      );
      paymentGroup.rotation.set(
        phases.parts.paymentRing.rx,
        phases.parts.paymentRing.ry,
        phases.parts.paymentRing.rz
      );

      courierGroup.position.set(
        phases.parts.courierBlade.x,
        phases.parts.courierBlade.y,
        phases.parts.courierBlade.z
      );
      courierGroup.rotation.set(
        phases.parts.courierBlade.rx,
        phases.parts.courierBlade.ry,
        phases.parts.courierBlade.rz
      );

      commsGroup.position.set(
        phases.parts.commsPlate.x,
        phases.parts.commsPlate.y,
        phases.parts.commsPlate.z
      );
      commsGroup.rotation.set(
        phases.parts.commsPlate.rx,
        phases.parts.commsPlate.ry,
        phases.parts.commsPlate.rz
      );

      coreGroup.position.set(
        phases.parts.coreSeal.x,
        phases.parts.coreSeal.y,
        phases.parts.coreSeal.z
      );
      coreGroup.rotation.set(
        phases.parts.coreSeal.rx,
        phases.parts.coreSeal.ry,
        phases.parts.coreSeal.rz
      );

      _targetVec.set(1, 1, phases.guidePinsScale);
      for (const dowel of dowelMeshes) {
        dowel.scale.copy(_targetVec);
      }

      // Subtle camera pull-back as pieces separate so exploded bounds stay framed
      camera.position.z = 7.6 + phases.explosion * 0.9;
    };

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync !== 'function') {
        timeoutId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 80);
        }
      };
      timeoutId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame((now) => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTimestamp) / 1000));
        lastTimestamp = now;

        const targetScroll = scrollTargetRef.current;
        const targetPtrX = reducedMotionRef.current ? 0 : pointerTargetRef.current.x;
        const targetPtrY = reducedMotionRef.current ? 0 : pointerTargetRef.current.y;

        if (reducedMotionRef.current || isSoftwareGl) {
          smoothedScroll = targetScroll;
          smoothedPointerX = targetPtrX;
          smoothedPointerY = targetPtrY;
        } else {
          smoothedScroll = THREE.MathUtils.damp(smoothedScroll, targetScroll, 9, dt);
          smoothedPointerX = THREE.MathUtils.damp(smoothedPointerX, targetPtrX, 7, dt);
          smoothedPointerY = THREE.MathUtils.damp(smoothedPointerY, targetPtrY, 7, dt);
        }

        applyTransformState(smoothedScroll, smoothedPointerX, smoothedPointerY);
        renderer.render(scene, camera);

        const stillSettling =
          !reducedMotionRef.current &&
          !isSoftwareGl &&
          (Math.abs(smoothedScroll - targetScroll) > 0.0005 ||
            Math.abs(smoothedPointerX - targetPtrX) > 0.0005 ||
            Math.abs(smoothedPointerY - targetPtrY) > 0.0005);

        const done = () => {
          renderBusy = false;
          if (renderDirty || stillSettling) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    };

    internalWakeRef.current = requestRender;
    if (externalWakeRef) {
      externalWakeRef.current = requestRender;
    }

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglUnavailable(true);
    };

    const handleContextRestored = () => {
      setWebglUnavailable(false);
      requestRender();
    };

    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    updateLayoutPosition();
    applyTransformState(smoothedScroll, smoothedPointerX, smoothedPointerY);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resizeObserver = new ResizeObserver(() => {
      updateLayoutPosition();
      requestRender();
    });
    resizeObserver.observe(container);

    requestRender();

    return () => {
      disposed = true;
      internalWakeRef.current = null;
      if (externalWakeRef) {
        externalWakeRef.current = null;
      }
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(timeoutId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      [
        outerFrameGeom,
        spineGeom,
        invoiceGeom,
        barGeom,
        paymentRingGeom,
        innerCollarGeom,
        courierGeom,
        courierLockGeom,
        commsGeom,
        coreGeom,
        coreBezelGeom,
        dowelGeom,
        contactGeom,
      ].forEach((g) => g.dispose());

      [
        brushedTitaniumMat,
        milledGunmetalMat,
        polishedChromeMat,
        satinPewterMat,
        obsidianCarbonMat,
        crimsonAlloyMat,
        violetAlloyMat,
        contactMat,
      ].forEach((m) => m.dispose());

      bumpMap.dispose();
      roughnessMap.dispose();
      contactTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglUnavailable) {
    const phases = computeHeroScrollPhases(scrollProgress);
    return (
      <div
        className="flex h-full w-full items-center justify-end pr-6 lg:pr-16 pointer-events-none"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 360 360"
          className="h-72 w-72 sm:h-96 sm:w-96 opacity-90"
          style={{
            transform: `translate3d(0, ${phases.explosion * -18}px, 0) scale(${1 + phases.explosion * 0.06})`,
          }}
        >
          <rect
            x="70"
            y="40"
            width="220"
            height="280"
            rx="10"
            fill="none"
            stroke="#18181B"
            strokeWidth="3"
          />
          <rect
            x={95 - phases.explosion * 36}
            y={72 - phases.explosion * 28}
            width="130"
            height="160"
            rx="4"
            fill="#E4E4E7"
            stroke="#18181B"
            strokeWidth="1.5"
          />
          <circle
            cx={220 + phases.explosion * 42}
            cy={165 - phases.explosion * 14}
            r="56"
            fill="none"
            stroke="#27272A"
            strokeWidth="8"
          />
          <polygon
            points="180,148 202,180 180,212 158,180"
            fill="#09090B"
            transform={`translate(0, ${phases.explosion * 12})`}
          />
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className="h-full w-full pointer-events-none"
      aria-hidden="true"
    />
  );
};
