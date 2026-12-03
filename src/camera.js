// City-builder camera: orbits a point on the ground.
// Mouse: left-drag pan (View tool), middle-drag pan, right-drag rotate/tilt, wheel zoom to cursor.
// Keys: WASD / arrows pan, Q/E rotate, R/F tilt.
import * as THREE from 'three';

const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();

export class CameraRig {
  constructor(camera, dom, bounds) {
    this.camera = camera;
    this.dom = dom;
    this.bounds = bounds;            // half-size of the playable area
    this.target = new THREE.Vector3(180, 0, 220);
    this.dist = 700;                 // current (smoothed)
    this.distGoal = 700;
    this.yaw = 0.7;
    this.yawGoal = 0.7;
    this.tilt = 0;                   // user offset on top of the automatic tilt
    this.tiltGoal = 0;
    this.keys = new Set();
    this.minDist = 25;
    this.maxDist = 1100;
    addEventListener('keydown', e => { if (!e.ctrlKey && !e.metaKey) this.keys.add(e.key.toLowerCase()); });
    addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    addEventListener('blur', () => this.keys.clear());
  }

  // Close up: look across the city; far away: look down like a map.
  pitch() {
    const t = (Math.log(this.dist) - Math.log(this.minDist)) / (Math.log(this.maxDist) - Math.log(this.minDist));
    return THREE.MathUtils.clamp(0.38 + t * 0.85 + this.tilt, 0.18, 1.48);
  }

  groundAt(clientX, clientY, out = new THREE.Vector3()) {
    const r = this.dom.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, this.camera);
    return ray.ray.intersectPlane(ground, out);
  }

  // Keep the ground point that was under the cursor under the cursor.
  panGrab(grab, clientX, clientY) {
    const now = this.groundAt(clientX, clientY);
    if (!now) return;
    this.target.x += grab.x - now.x;
    this.target.z += grab.z - now.z;
    this.clamp();
    this.apply();
  }

  rotate(dx, dy) {
    this.yawGoal -= dx * 0.006;
    this.tiltGoal = THREE.MathUtils.clamp(this.tiltGoal + dy * 0.004, -0.6, 0.6);
  }

  zoom(deltaY, clientX, clientY) {
    this.distGoal = THREE.MathUtils.clamp(this.distGoal * Math.exp(deltaY * 0.0012), this.minDist, this.maxDist);
    this.zoomAnchor = { x: clientX, y: clientY };
  }

  clamp() {
    const b = this.bounds;
    this.target.x = THREE.MathUtils.clamp(this.target.x, -b, b);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -b, b);
  }

  apply() {
    const p = this.pitch(), cp = Math.cos(p);
    this.camera.position.set(
      this.target.x + this.dist * cp * Math.sin(this.yaw),
      this.dist * Math.sin(p),
      this.target.z + this.dist * cp * Math.cos(this.yaw));
    if (this.heightAt) {
      const minY = this.heightAt(this.camera.position.x, this.camera.position.z) + 6;
      if (this.camera.position.y < minY) this.camera.position.y = minY;
    }
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  update(dt) {
    // keyboard pan relative to the view direction
    const k = this.keys, speed = this.dist * 1.1 * dt;
    let fx = 0, fz = 0;
    if (k.has('w') || k.has('arrowup')) fz -= 1;
    if (k.has('s') || k.has('arrowdown')) fz += 1;
    if (k.has('a') || k.has('arrowleft')) fx -= 1;
    if (k.has('d') || k.has('arrowright')) fx += 1;
    if (k.has('q')) this.yawGoal += 1.6 * dt;
    if (k.has('e')) this.yawGoal -= 1.6 * dt;
    if (k.has('r')) this.tiltGoal = Math.min(0.6, this.tiltGoal + dt);
    if (k.has('f')) this.tiltGoal = Math.max(-0.6, this.tiltGoal - dt);
    if (fx || fz) {
      const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
      this.target.x += (fx * c + fz * s) * speed;
      this.target.z += (-fx * s + fz * c) * speed;
      this.clamp();
    }

    const a = 1 - Math.exp(-dt * 12);
    let anchor = null;
    if (this.zoomAnchor && Math.abs(this.distGoal - this.dist) > 0.01) anchor = this.groundAt(this.zoomAnchor.x, this.zoomAnchor.y);
    this.dist += (this.distGoal - this.dist) * a;
    this.yaw += (this.yawGoal - this.yaw) * a;
    this.tilt += (this.tiltGoal - this.tilt) * a;
    this.apply();
    if (anchor) this.panGrab(anchor, this.zoomAnchor.x, this.zoomAnchor.y);
  }
}
