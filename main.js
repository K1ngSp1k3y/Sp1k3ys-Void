
        import * as THREE from 'three';
        import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
        import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
        import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
        import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
        import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
        import { createApiClient } from './api.js';
        import { createLocalScannerClient } from './api.js';

        const BLACK_HOLE_RADIUS = 1.3;
        const DISK_INNER_RADIUS = BLACK_HOLE_RADIUS + 0.2;
        const DISK_OUTER_RADIUS = 8.0;
        const DISK_TILT_ANGLE = Math.PI / 2.12;

        // Position black hole off to the right side of the screen
        const BLACK_HOLE_WORLD_POS = new THREE.Vector3(2.4, -0.35, -2.4);

        const scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(0x040102, 0.025);

        const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 4000);
        camera.position.set(-5.7, 3.4, 5.7);

        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
        renderer.setSize(window.innerWidth, window.innerHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.2;
        document.body.appendChild(renderer.domElement);

        const composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));

        const bloomPass = new UnrealBloomPass(
            new THREE.Vector2(window.innerWidth, window.innerHeight),
            0.8, 0.7, 0.8
        );
        composer.addPass(bloomPass);

        const lensingShader = {
            uniforms: {
                "tDiffuse": { value: null },
                "blackHoleScreenPos": { value: new THREE.Vector2(0.5, 0.5) },
                "lensingStrength": { value: 0.12 },
                "lensingRadius": { value: 0.3 },
                "aspectRatio": { value: window.innerWidth / window.innerHeight },
                "chromaticAberration": { value: 0.005 }
            },
            vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `
                uniform sampler2D tDiffuse;
                uniform vec2 blackHoleScreenPos;
                uniform float lensingStrength;
                uniform float lensingRadius;
                uniform float aspectRatio;
                uniform float chromaticAberration;
                varying vec2 vUv;
                
                void main() {
                    vec2 screenPos = vUv;
                    vec2 toCenter = screenPos - blackHoleScreenPos;
                    toCenter.x *= aspectRatio;
                    float dist = length(toCenter);
                    
                    float distortionAmount = lensingStrength / (dist * dist + 0.003);
                    distortionAmount = clamp(distortionAmount, 0.0, 0.7);
                    float falloff = smoothstep(lensingRadius, lensingRadius * 0.3, dist);
                    distortionAmount *= falloff;
                    
                    vec2 offset = dist > 0.0001 ? normalize(toCenter) * distortionAmount : vec2(0.0);
                    offset.x /= aspectRatio;
                    
                    vec2 distortedUvR = clamp(screenPos - offset * (1.0 + chromaticAberration), 0.001, 0.999);
                    vec2 distortedUvG = clamp(screenPos - offset, 0.001, 0.999);
                    vec2 distortedUvB = clamp(screenPos - offset * (1.0 - chromaticAberration), 0.001, 0.999);
                    
                    float r = texture2D(tDiffuse, distortedUvR).r;
                    float g = texture2D(tDiffuse, distortedUvG).g;
                    float b = texture2D(tDiffuse, distortedUvB).b;
                    
                    gl_FragColor = vec4(r, g, b, 1.0);
                }`
        };
        const lensingPass = new ShaderPass(lensingShader);
        composer.addPass(lensingPass);

        // Orbit around world origin while black hole sits off to the right
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.035;
        controls.rotateSpeed = 0.4;
        controls.autoRotate = false;
        controls.target.set(0, 0, 0);
        controls.enablePan = false;
        controls.enableZoom = false;

        // Lock camera distance so accidental wheel or pinch gestures cannot zoom in or out
        const lockedDistance = camera.position.length();
        function setVoidCameraPreset(preset = 'default') {
            const presets = {
                default: new THREE.Vector3(-5.7, 3.4, 5.7),
                close: new THREE.Vector3(-7.7, 1.35, 3.8),
                top: new THREE.Vector3(0.15, 8.6, 0.6),
                drift: new THREE.Vector3(-5.7, 3.4, 5.7)
            };
            const nextPosition = (presets[preset] || presets.default).clone().setLength(lockedDistance);
            camera.up.set(0, preset === 'top' ? 0 : 1, preset === 'top' ? -1 : 0);
            camera.position.copy(nextPosition);
            controls.target.set(0, 0, 0);
            controls.autoRotate = preset === 'drift';
            controls.autoRotateSpeed = 0.32;
            controls.update();
        }
        controls.minDistance = lockedDistance;
        controls.maxDistance = lockedDistance;
        controls.update();

        renderer.domElement.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
        renderer.domElement.addEventListener('touchmove', (e) => {
            if (e.touches && e.touches.length > 1) e.preventDefault();
        }, { passive: false });

        // Purple Starfield
        const starGeometry = new THREE.BufferGeometry();
        const starCount = Math.min(60000, Math.max(18000, Math.floor((navigator.hardwareConcurrency || 4) * 6500)));
        const starPositions = new Float32Array(starCount * 3);
        const starColors = new Float32Array(starCount * 3);
        const starSizes = new Float32Array(starCount);
        const starTwinkle = new Float32Array(starCount);
        const starFieldRadius = 2000;
        const starPalette = [
            new THREE.Color(0xdbbef6), new THREE.Color(0xc393f0), new THREE.Color(0xab68ea),
            new THREE.Color(0x933de4), new THREE.Color(0x8728e2)
        ];

        for (let i = 0; i < starCount; i++) {
            const i3 = i * 3;
            const phi = Math.acos(-1 + (2 * i) / starCount);
            const theta = Math.sqrt(starCount * Math.PI) * phi;
            const radius = Math.cbrt(Math.random()) * starFieldRadius + 100;

            starPositions[i3] = radius * Math.sin(phi) * Math.cos(theta);
            starPositions[i3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
            starPositions[i3 + 2] = radius * Math.cos(phi);

            const starColor = starPalette[Math.floor(Math.random() * starPalette.length)].clone();
            starColor.multiplyScalar(Math.random() * 0.7 + 0.3);
            starColors[i3] = starColor.r;
            starColors[i3 + 1] = starColor.g;
            starColors[i3 + 2] = starColor.b;
            starSizes[i] = THREE.MathUtils.randFloat(0.6, 3.0);
            starTwinkle[i] = Math.random() * Math.PI * 2;
        }
        starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
        starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
        starGeometry.setAttribute('size', new THREE.BufferAttribute(starSizes, 1));
        starGeometry.setAttribute('twinkle', new THREE.BufferAttribute(starTwinkle, 1));

        const starMaterial = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uPixelRatio: { value: renderer.getPixelRatio() },
                uStarBrightness: { value: 1.0 }
            },
            vertexShader: `
                uniform float uTime;
                uniform float uPixelRatio;
                attribute float size;
                attribute float twinkle;
                varying vec3 vColor;
                varying float vTwinkle;
                
                void main() {
                    vColor = color;
                    vTwinkle = sin(uTime * 2.5 + twinkle) * 0.5 + 0.5;
                    
                    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                    gl_PointSize = size * uPixelRatio * (300.0 / -mvPosition.z);
                    gl_Position = projectionMatrix * mvPosition;
                }
            `,
            fragmentShader: `
                uniform float uStarBrightness;
                varying vec3 vColor;
                varying float vTwinkle;
                
                void main() {
                    float dist = distance(gl_PointCoord, vec2(0.5));
                    if (dist > 0.5) discard;
                    
                    float alpha = 1.0 - smoothstep(0.0, 0.5, dist);
                    alpha *= (0.2 + vTwinkle * 0.8);
                    
                    gl_FragColor = vec4(vColor * uStarBrightness, alpha);
                }
            `,
            transparent: true,
            vertexColors: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });

        const stars = new THREE.Points(starGeometry, starMaterial);
        scene.add(stars);

        // Black Hole Group offset to the right
        const blackHoleGroup = new THREE.Group();
        blackHoleGroup.position.copy(BLACK_HOLE_WORLD_POS);
        scene.add(blackHoleGroup);

        const eventHorizonGeom = new THREE.SphereGeometry(BLACK_HOLE_RADIUS * 1.05, 128, 64);
        const eventHorizonMat = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 },
                uCameraPosition: { value: camera.position },
                uGlowColor: { value: new THREE.Color(0x9333ea) }
            },
            vertexShader: `
                varying vec3 vNormal;
                varying vec3 vWorldPosition;
                void main() {
                    vNormal = normalize(mat3(modelMatrix) * normal);
                    vec4 worldPos = modelMatrix * vec4(position, 1.0);
                    vWorldPosition = worldPos.xyz;
                    gl_Position = projectionMatrix * viewMatrix * worldPos;
                }
            `,
            fragmentShader: `
                uniform float uTime;
                uniform vec3 uCameraPosition;
                uniform vec3 uGlowColor;
                varying vec3 vNormal;
                varying vec3 vWorldPosition;
                
                void main() {
                    vec3 viewDirection = normalize(uCameraPosition - vWorldPosition);
                    float fresnel = 1.0 - abs(dot(vNormal, viewDirection));
                    fresnel = pow(fresnel, 2.5);
                    
                    float pulse = sin(uTime * 2.5) * 0.15 + 0.85;
                    
                    gl_FragColor = vec4(uGlowColor * fresnel * pulse, fresnel * 0.4);
                }
            `,
            transparent: true,
            blending: THREE.AdditiveBlending,
            side: THREE.BackSide
        });

        const eventHorizon = new THREE.Mesh(eventHorizonGeom, eventHorizonMat);
        blackHoleGroup.add(eventHorizon);

        const blackHoleGeom = new THREE.SphereGeometry(BLACK_HOLE_RADIUS, 128, 64);
        const blackHoleMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
        const blackHoleMesh = new THREE.Mesh(blackHoleGeom, blackHoleMat);
        blackHoleMesh.renderOrder = 0;
        blackHoleGroup.add(blackHoleMesh);

        const diskGeometry = new THREE.RingGeometry(DISK_INNER_RADIUS, DISK_OUTER_RADIUS, 256, 128);
        const diskMaterial = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0.0 },
                uColorHot: { value: new THREE.Color(0xdbbef6) },
                uColorMid1: { value: new THREE.Color(0xc393f0) },
                uColorMid2: { value: new THREE.Color(0xab68ea) },
                uColorMid3: { value: new THREE.Color(0x933de4) },
                uColorOuter: { value: new THREE.Color(0x8728e2) },
                uNoiseScale: { value: 2.5 },
                uFlowSpeed: { value: 0.22 },
                uDensity: { value: 1.3 }
            },
            vertexShader: `
                varying vec2 vUv;
                varying float vRadius;
                varying float vAngle;
                void main() {
                    vUv = uv;
                    vRadius = length(position.xy);
                    vAngle = atan(position.y, position.x);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }
            `,
            fragmentShader: `
                uniform float uTime;
                uniform vec3 uColorHot;
                uniform vec3 uColorMid1;
                uniform vec3 uColorMid2;
                uniform vec3 uColorMid3;
                uniform vec3 uColorOuter;
                uniform float uNoiseScale;
                uniform float uFlowSpeed;
                uniform float uDensity;

                varying vec2 vUv;
                varying float vRadius;
                varying float vAngle;

                vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
                vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
                vec4 permute(vec4 x) { return mod289(((x*34.0)+1.0)*x); }
                vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
                
                float snoise(vec3 v) {
                    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
                    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
                    vec3 i  = floor(v + dot(v, C.yyy) );
                    vec3 x0 = v - i + dot(i, C.xxx) ;
                    vec3 g = step(x0.yzx, x0.xyz);
                    vec3 l = 1.0 - g;
                    vec3 i1 = min( g.xyz, l.zxy );
                    vec3 i2 = max( g.xyz, l.zxy );
                    vec3 x1 = x0 - i1 + C.xxx;
                    vec3 x2 = x0 - i2 + C.yyy;
                    vec3 x3 = x0 - D.yyy;
                    i = mod289(i);
                    vec4 p = permute( permute( permute( 
                             i.z + vec4(0.0, i1.z, i2.z, 1.0 ))
                           + i.y + vec4(0.0, i1.y, i2.y, 1.0 ))
                           + i.x + vec4(0.0, i1.x, i2.x, 1.0 ));
                    float n_ = 0.142857142857;
                    vec3  ns = n_ * D.wyz - D.xzx;
                    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
                    vec4 x_ = floor(j * ns.z);
                    vec4 y_ = floor(j - 7.0 * x_ );
                    vec4 x = x_ *ns.x + ns.yyyy;
                    vec4 y = y_ *ns.x + ns.yyyy;
                    vec4 h = 1.0 - abs(x) - abs(y);
                    vec4 b0 = vec4( x.xy, y.xy );
                    vec4 b1 = vec4( x.zw, y.zw );
                    vec4 s0 = floor(b0)*2.0 + 1.0;
                    vec4 s1 = floor(b1)*2.0 + 1.0;
                    vec4 sh = -step(h, vec4(0.0));
                    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy ;
                    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww ;
                    vec3 p0 = vec3(a0.xy,h.x);
                    vec3 p1 = vec3(a0.zw,h.y);
                    vec3 p2 = vec3(a1.xy,h.z);
                    vec3 p3 = vec3(a1.zw,h.w);
                    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
                    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
                    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
                    m = m * m;
                    return 42.0 * dot( m*m, vec4( dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3) ) );
                }

                void main() {
                    float normalizedRadius = smoothstep(${DISK_INNER_RADIUS.toFixed(2)}, ${DISK_OUTER_RADIUS.toFixed(2)}, vRadius);
                    
                    float spiral = vAngle * 3.0 - (1.0 / (normalizedRadius + 0.1)) * 2.0;
                    vec2 noiseUv = vec2(vUv.x + uTime * uFlowSpeed * (2.0 / (vRadius * 0.3 + 1.0)) + sin(spiral) * 0.1, vUv.y * 0.8 + cos(spiral) * 0.1);
                    float noiseVal1 = snoise(vec3(noiseUv * uNoiseScale, uTime * 0.15));
                    float noiseVal2 = snoise(vec3(noiseUv * uNoiseScale * 3.0 + 0.8, uTime * 0.22));
                    float noiseVal3 = snoise(vec3(noiseUv * uNoiseScale * 6.0 + 1.5, uTime * 0.3));
                    
                    float noiseVal = (noiseVal1 * 0.45 + noiseVal2 * 0.35 + noiseVal3 * 0.2);
                    noiseVal = (noiseVal + 1.0) * 0.5;
                    
                    vec3 color = uColorOuter;
                    color = mix(color, uColorMid3, smoothstep(0.0, 0.25, normalizedRadius));
                    color = mix(color, uColorMid2, smoothstep(0.2, 0.55, normalizedRadius));
                    color = mix(color, uColorMid1, smoothstep(0.5, 0.75, normalizedRadius));
                    color = mix(color, uColorHot, smoothstep(0.7, 0.95, normalizedRadius));
                    
                    color *= (0.5 + noiseVal * 1.0);
                    float brightness = pow(1.0 - normalizedRadius, 1.0) * 3.5 + 0.5;
                    brightness *= (0.3 + noiseVal * 2.2);
                    
                    float pulse = sin(uTime * 1.8 + normalizedRadius * 12.0 + vAngle * 2.0) * 0.15 + 0.85;
                    brightness *= pulse;
                    
                    float alpha = uDensity * (0.2 + noiseVal * 0.9);
                    alpha *= smoothstep(0.0, 0.15, normalizedRadius);
                    alpha *= (1.0 - smoothstep(0.85, 1.0, normalizedRadius));
                    alpha = clamp(alpha, 0.0, 1.0);

                    gl_FragColor = vec4(color * brightness, alpha);
                }
            `,
            transparent: true,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        });

        const accretionDisk = new THREE.Mesh(diskGeometry, diskMaterial);
        accretionDisk.rotation.x = DISK_TILT_ANGLE;
        accretionDisk.rotation.y = -0.28;
        accretionDisk.renderOrder = 1;
        blackHoleGroup.add(accretionDisk);

        // ─── Void color themes (100+) + look modifiers ───────────────────
        function hexToRgb(hex) {
            const h = hex.replace('#', '');
            const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
            return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        }
        function rgba(hex, a) {
            const [r, g, b] = hexToRgb(hex);
            return `rgba(${r}, ${g}, ${b}, ${a})`;
        }
        function shade(hex, f) {
            const [r, g, b] = hexToRgb(hex);
            const c = (x) => Math.max(0, Math.min(255, Math.round(x * f)));
            return '#' + [c(r), c(g), c(b)].map(x => x.toString(16).padStart(2, '0')).join('');
        }

        // Curated named themes (100+)
        const THEME_SEEDS = [
            ['Nebula', '#a855f7'], ['Rose Gold', '#d4a574'], ['Crimson', '#e11d48'], ['Ocean', '#0ea5e9'],
            ['Aurora', '#34d399'], ['Ember', '#f97316'], ['Midnight', '#6366f1'], ['Pearl', '#e2e8f0'],
            ['Obsidian', '#64748b'], ['Sapphire', '#3b82f6'], ['Ruby', '#dc2626'], ['Jade', '#10b981'],
            ['Amethyst', '#8b5cf6'], ['Topaz', '#f59e0b'], ['Coral', '#fb7185'], ['Mint', '#2dd4bf'],
            ['Lavender', '#c4b5fd'], ['Sunset', '#f43f5e'], ['Twilight', '#7c3aed'], ['Frost', '#67e8f9'],
            ['Blood Moon', '#991b1b'], ['Solar Flare', '#ea580c'], ['Deep Sea', '#0e7490'], ['Forest', '#166534'],
            ['Champagne', '#f0d9b5'], ['Copper', '#b45309'], ['Platinum', '#cbd5e1'], ['Noir', '#1e293b'],
            ['Candy', '#f472b6'], ['Electric', '#22d3ee'], ['Poison', '#84cc16'], ['Royal', '#4c1d95'],
            ['Sandstorm', '#d97706'], ['Glacier', '#a5f3fc'], ['Volcano', '#b91c1c'], ['Moss', '#4d7c0f'],
            ['Iris', '#818cf8'], ['Peach', '#fdba74'], ['Slate', '#94a3b8'], ['Magenta', '#d946ef'],
            ['Cyan Pulse', '#06b6d4'], ['Honey', '#fbbf24'], ['Ink', '#0f172a'], ['Blush', '#fda4af'],
            ['Teal Mirage', '#14b8a6'], ['Violet Storm', '#6d28d9'], ['Golden Hour', '#eab308'], ['Arctic', '#e0f2fe'],
            ['Crimson Silk', '#be123c'], ['Neon Lime', '#a3e635'], ['Dusty Rose', '#e11d72'], ['Cobalt', '#1d4ed8'],
            ['Amberglow', '#f59e0b'], ['Seafoam', '#5eead4'], ['Grape', '#7e22ce'], ['Ivory', '#fef3c7'],
            ['Steel', '#475569'], ['Flamingo', '#fb7185'], ['Pine', '#14532d'], ['Ultraviolet', '#5b21b6'],
            ['Tangerine', '#fb923c'], ['Cerulean', '#0284c7'], ['Maroon', '#7f1d1d'], ['Chartreuse', '#bef264'],
            ['Orchid', '#e879f9'], ['Walnut', '#78350f'], ['Skyline', '#38bdf8'], ['Raven', '#334155'],
            ['Bubblegum', '#f9a8d4'], ['Abyss', '#020617'], ['Sunrise', '#fb923c'], ['Moonstone', '#e2e8f0'],
            ['Dragonfire', '#ef4444'], ['Lagoon', '#2dd4bf'], ['Heliotrope', '#a78bfa'], ['Bronze', '#a16207'],
            ['Silvermist', '#f1f5f9'], ['Eclipse', '#111827'], ['Poppy', '#ef4444'], ['Kelp', '#365314'],
            ['Wisteria', '#c084fc'], ['Cinnamon', '#9a3412'], ['Aquamarine', '#22d3ee'], ['Charcoal', '#374151'],
            ['Sakura', '#f9a8d4'], ['Meteor', '#fbbf24'], ['Indigo Deep', '#312e81'], ['Pistachio', '#86efac'],
            ['Velvet', '#9f1239'], ['Horizon', '#0ea5e9'], ['Lilac', '#ddd6fe'], ['Espresso', '#451a03'],
            ['Neon Pink', '#ec4899'], ['Arctic Fox', '#f8fafc'], ['Basil', '#15803d'], ['Stormcloud', '#64748b'],
            ['Solar Wind', '#fde68a'], ['Berry', '#db2777'], ['Tidepool', '#155e75'], ['Ghost', '#f3f4f6'],
            ['Plasma', '#c026d3'], ['Cedar', '#854d0e'], ['Azure', '#2563eb'], ['Smoke', '#6b7280'],
            ['Lotus', '#f0abfc'], ['Inferno', '#dc2626'], ['Breeze', '#7dd3fc'], ['Onyx', '#030712'],
            ['Mango', '#f59e0b'], ['Periwinkle', '#a5b4fc'], ['Mahogany', '#7c2d12'], ['Spring', '#4ade80'],
            ['Noir Rose', '#881337'], ['Iceberg', '#bae6fd'], ['Prism', '#e879f9'], ['Dusk', '#4c1d95']
        ];

        function buildTheme(name, accentHex) {
            const accent = accentHex;
            const accent2 = shade(accent, 1.25);
            const accent3 = shade(accent, 0.7);
            const deep = shade(accent, 0.35);
            const edge = shade(accent, 1.55);
            const core = shade(accent, 0.12);
            const bgInner = shade(accent, 0.18);
            const bgOuter = shade(accent, 0.05);
            return {
                name,
                css: {
                    '--void-bg-inner': bgInner,
                    '--void-bg-outer': bgOuter,
                    '--accent': accent,
                    '--accent-2': accent2,
                    '--accent-3': accent3,
                    '--accent-deep': deep,
                    '--text': edge,
                    '--text-dim': rgba(edge, 0.65),
                    '--glass-border': rgba(edge, 0.28),
                    '--glass-fill': rgba(accent, 0.16),
                    '--glass-fill-2': rgba(accent3, 0.22),
                    '--glass-fill-3': rgba(core, 0.55),
                    '--glass-hover': rgba(accent2, 0.28),
                    '--glass-active': rgba(accent2, 0.32),
                    '--btn-grad-a': rgba(accent2, 0.42),
                    '--btn-grad-b': rgba(accent3, 0.4),
                    '--orb-core': core,
                    '--orb-mid': accent,
                    '--orb-edge': edge,
                    '--glow': rgba(accent, 0.65)
                },
                disk: [
                    parseInt(shade(accent, 1.6).slice(1), 16),
                    parseInt(shade(accent, 1.25).slice(1), 16),
                    parseInt(accent.slice(1), 16),
                    parseInt(shade(accent, 0.75).slice(1), 16),
                    parseInt(shade(accent, 0.55).slice(1), 16)
                ],
                glow: parseInt(accent.slice(1), 16),
                fog: parseInt(shade(accent, 0.08).slice(1), 16),
                stars: [
                    parseInt(shade(accent, 1.5).slice(1), 16),
                    parseInt(shade(accent, 1.2).slice(1), 16),
                    parseInt(accent.slice(1), 16),
                    parseInt(shade(accent, 0.8).slice(1), 16),
                    parseInt(shade(accent, 0.6).slice(1), 16)
                ]
            };
        }

        const VOID_THEMES = {};
        THEME_SEEDS.forEach(([name, hex]) => {
            const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
            VOID_THEMES[id] = buildTheme(name, hex);
        });

        let currentThemeId = 'nebula';
        const baseDiskTilt = DISK_TILT_ANGLE;
        const lookMods = {
            diskBright: 1,
            flowSpeed: 1,
            glow: 1,
            diskTilt: 1,
            starDim: 1
        };
        const baseDiskDensity = diskMaterial.uniforms.uDensity.value;
        const baseFlowSpeed = diskMaterial.uniforms.uFlowSpeed.value;

        function applyLookMods() {
            diskMaterial.uniforms.uDensity.value = baseDiskDensity * lookMods.diskBright;
            diskMaterial.uniforms.uFlowSpeed.value = baseFlowSpeed * lookMods.flowSpeed;
            const theme = VOID_THEMES[currentThemeId] || VOID_THEMES.nebula;
            const g = new THREE.Color(theme.glow);
            g.multiplyScalar(lookMods.glow);
            eventHorizonMat.uniforms.uGlowColor.value.copy(g);
            accretionDisk.rotation.x = baseDiskTilt * lookMods.diskTilt;
            starMaterial.uniforms.uStarBrightness.value = lookMods.starDim;
        }

        function updateStarColors(theme) {
            const colors = starGeometry.getAttribute('color');
            for (let i = 0; i < starCount; i++) {
                const c = new THREE.Color(theme.stars[i % theme.stars.length]);
                c.multiplyScalar(0.35 + (i % 7) * 0.1);
                colors.setXYZ(i, c.r, c.g, c.b);
            }
            colors.needsUpdate = true;
        }

        function applyVoidTheme(themeId) {
            if (!VOID_THEMES[themeId]) themeId = 'nebula';
            currentThemeId = themeId;
            const theme = VOID_THEMES[themeId];
            const root = document.documentElement;
            Object.entries(theme.css).forEach(([k, v]) => root.style.setProperty(k, v));
            document.body.style.background = `radial-gradient(ellipse at center, ${theme.css['--void-bg-inner']} 0%, ${theme.css['--void-bg-outer']} 70%)`;

            const [hot, m1, m2, m3, outer] = theme.disk;
            diskMaterial.uniforms.uColorHot.value.setHex(hot);
            diskMaterial.uniforms.uColorMid1.value.setHex(m1);
            diskMaterial.uniforms.uColorMid2.value.setHex(m2);
            diskMaterial.uniforms.uColorMid3.value.setHex(m3);
            diskMaterial.uniforms.uColorOuter.value.setHex(outer);
            eventHorizonMat.uniforms.uGlowColor.value.setHex(theme.glow);
            if (scene.fog) scene.fog.color.setHex(theme.fog);

            updateStarColors(theme);
            applyLookMods();

            document.querySelectorAll('.theme-btn').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.theme === themeId);
            });
            const sub = document.querySelector('.sidebar-subtitle');
            if (sub) sub.textContent = theme.name + ' Singularity';
            const badge = document.getElementById('settingsThemeBadge');
            if (badge) badge.textContent = theme.name;

            // Liquid-glass surfaces follow theme tokens everywhere
            document.querySelectorAll('.liquid-sidebar, .spikey-workspace, .ddg-window, .dashboard-shell, .settings-panel, .mini-ai-box').forEach(el => {
                el.style.borderColor = theme.css['--glass-border'] || '';
            });
            document.querySelectorAll('.ai-model-select, .ddg-search-input, .spikey-input, .mini-input, .dashboard-input, .theme-search').forEach(el => {
                el.style.borderColor = theme.css['--glass-border'] || '';
                el.style.color = theme.css['--text'] || '';
            });

            try { localStorage.setItem('void-theme', themeId); } catch (_) {}
        }

        function renderThemeGrid(filter = '') {
            const grid = document.getElementById('themeGridLg');
            if (!grid) return;
            const q = filter.trim().toLowerCase();
            grid.innerHTML = '';
            Object.entries(VOID_THEMES).forEach(([id, theme]) => {
                if (q && !theme.name.toLowerCase().includes(q) && !id.includes(q)) return;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'theme-btn' + (id === currentThemeId ? ' active' : '');
                btn.dataset.theme = id;
                const sw = document.createElement('span');
                sw.className = 'theme-swatch';
                sw.style.background = `radial-gradient(circle at 35% 35%, ${theme.css['--orb-core']}, ${theme.css['--accent']} 60%, ${theme.css['--orb-edge']})`;
                const lab = document.createElement('span');
                lab.textContent = theme.name;
                btn.appendChild(sw);
                btn.appendChild(lab);
                btn.addEventListener('click', () => applyVoidTheme(id));
                grid.appendChild(btn);
            });
        }

        // Liquid Glass UI Sidebar Hover / Touch Reveal & Navigation Bindings
        const sidebarEl = document.getElementById('liquidSidebar');
        const hoverZoneEl = document.getElementById('leftHoverZone');
        const navHomeBtn = document.getElementById('navHomeBtn');
        const navSpikeyBtn = document.getElementById('navSpikeyBtn');
        const navDdgBtn = document.getElementById('navDdgBtn');
        const navSettingsBtn = document.getElementById('navSettingsBtn');
        const navSnowflakeBtn = document.getElementById('navSnowflakeBtn');
        const settingsOverlay = document.getElementById('settingsOverlay');
        const closeSettingsBtn = document.getElementById('closeSettingsBtn');
        const snowflakeOverlay = document.getElementById('snowflakeOverlay');
        const closeSnowflakeBtn = document.getElementById('closeSnowflakeBtn');
        const navEmailBtn = document.getElementById('navEmailBtn');
        const emailOverlay = document.getElementById('emailOverlay');
        const closeEmailBtn = document.getElementById('closeEmailBtn');
        const navEmailFinderBtn = document.getElementById('navEmailFinderBtn');
        const emailFinderOverlay = document.getElementById('emailFinderOverlay');
        const navTracerBtn = document.getElementById('navTracerBtn');
        const tracerOverlay = document.getElementById('tracerOverlay');
        const closeTracerBtn = document.getElementById('closeTracerBtn');
        const navIpIntelBtn = document.getElementById('navIpIntelBtn');
        const ipIntelOverlay = document.getElementById('ipIntelOverlay');
        const closeIpIntelBtn = document.getElementById('closeIpIntelBtn');
        const navOsintBtn = document.getElementById('navOsintBtn');
        const osintOverlay = document.getElementById('osintOverlay');
        const closeOsintBtn = document.getElementById('closeOsintBtn');
        const ddgWindowOverlay = document.getElementById('ddgWindowOverlay');
        const ddgWindow = document.getElementById('ddgWindow');
        const closeDdgBtn = document.getElementById('closeDdgBtn');
        const ddgCloseDot = document.getElementById('ddgCloseDot');
        const ddgMinDot = document.getElementById('ddgMinDot');
        const ddgMaxDot = document.getElementById('ddgMaxDot');
        const ddgSearchForm = document.getElementById('ddgSearchForm');
        const ddgSearchInput = document.getElementById('ddgSearchInput');
        const ddgNativeResults = document.getElementById('ddgNativeResults');
        const ddgModeStatus = document.getElementById('ddgModeStatus');
        const ddgExternalLink = document.getElementById('ddgExternalLink');
        const nebulaSiteIntelView = document.getElementById('nebulaSiteIntelView');
        const nebulaSiteFrame = document.getElementById('nebulaSiteFrame');
        const nebulaSiteTitle = document.getElementById('nebulaSiteTitle');
        const nebulaSiteUrl = document.getElementById('nebulaSiteUrl');
        const nebulaAiThoughts = document.getElementById('nebulaAiThoughts');
        const nebulaBackResultsBtn = document.getElementById('nebulaBackResultsBtn');
        const nebulaReloadSiteBtn = document.getElementById('nebulaReloadSiteBtn');
        const nebulaAnalyzeAgainBtn = document.getElementById('nebulaAnalyzeAgainBtn');
        const nebulaContinueChatBtn = document.getElementById('nebulaContinueChatBtn');
        let nebulaCurrentPage = null;
        let nebulaThoughtRequest = 0;
        let ddgInitialized = false;

        const spikeyOverlay = document.getElementById('spikeyOverlay');
        const closeSpikeyBtn = document.getElementById('closeSpikeyBtn');
        const minimizeSpikeyBtn = document.getElementById('minimizeSpikeyBtn');
        const clearChatBtn = document.getElementById('clearChatBtn');
        const puterSignInBtn = document.getElementById('puterSignInBtn');
        const fullModelSelect = document.getElementById('fullModelSelect');
        const spikeyForm = document.getElementById('spikeyForm');
        const spikeyInput = document.getElementById('spikeyInput');
        const spikeyMessages = document.getElementById('spikeyMessages');
        const attachmentPreviewBar = document.getElementById('attachmentPreviewBar');

        const miniAiBox = document.getElementById('miniAiBox');
        const miniAiHeader = document.getElementById('miniAiHeader');
        const miniExpandBtn = document.getElementById('miniExpandBtn');
        const miniToggleBtn = document.getElementById('miniToggleBtn');
        const miniModelSelect = document.getElementById('miniModelSelect');
        const miniAttachBtn = document.getElementById('miniAttachBtn');
        const miniMessages = document.getElementById('miniMessages');
        const miniForm = document.getElementById('miniForm');
        const miniInput = document.getElementById('miniInput');
        const chatSessionSelect = document.getElementById('chatSessionSelect');
        const newChatBtn = document.getElementById('newChatBtn');
        const aiPresetSelect = document.getElementById('aiPresetSelect');
        const spikeyAiStatus = document.getElementById('spikeyAiStatus');

        const btnUploadFiles = document.getElementById('btnUploadFiles');
        const btnUploadFolder = document.getElementById('btnUploadFolder');
        const btnUploadTxt = document.getElementById('btnUploadTxt');
        const btnUploadImgs = document.getElementById('btnUploadImgs');
        const btnShareScreen = document.getElementById('btnShareScreen');
        const inputFiles = document.getElementById('inputFiles');
        const inputFolder = document.getElementById('inputFolder');
        const inputTxt = document.getElementById('inputTxt');
        const inputImgs = document.getElementById('inputImgs');

        let selectedModel = fullModelSelect.value;
        let pendingAttachments = [];
        let chatHistory = [];
        const CHAT_STORAGE_KEY = 'k1ng-spikey-void-chat-sessions-v1';
        let chatSessions = [];
        let activeChatSessionId = '';
        let hideSidebarTimer = null;
        let suppressHoverUntilLeave = false;

        function openSidebar() {
            if (suppressHoverUntilLeave) return;
            clearTimeout(hideSidebarTimer);
            sidebarEl.classList.add('is-open');
        }

        function scheduleHideSidebar() {
            clearTimeout(hideSidebarTimer);
            hideSidebarTimer = setTimeout(() => {
                sidebarEl.classList.remove('is-open');
            }, 220);
        }

        function forceCloseSidebar() {
            clearTimeout(hideSidebarTimer);
            suppressHoverUntilLeave = true;
            sidebarEl.classList.remove('is-open');
        }

        hoverZoneEl.addEventListener('pointerenter', openSidebar);
        hoverZoneEl.addEventListener('pointerleave', scheduleHideSidebar);
        sidebarEl.addEventListener('pointerenter', openSidebar);
        sidebarEl.addEventListener('pointerleave', () => {
            suppressHoverUntilLeave = false;
            scheduleHideSidebar();
        });

        window.addEventListener('pointermove', (e) => {
            if (e.clientX > 260) {
                suppressHoverUntilLeave = false;
            }
            if (e.clientX <= 36 && !suppressHoverUntilLeave) {
                openSidebar();
            } else if (e.clientX > 260 && sidebarEl.classList.contains('is-open')) {
                scheduleHideSidebar();
            }
        }, { passive: true });

        function syncModelSelection(newModel) {
            selectedModel = newModel;
            fullModelSelect.value = newModel;
            miniModelSelect.value = newModel;
        }

        fullModelSelect.addEventListener('change', (e) => syncModelSelection(e.target.value));
        miniModelSelect.addEventListener('change', (e) => syncModelSelection(e.target.value));

        function setSpikeyAiStatus(message, state = 'idle') {
            if (!spikeyAiStatus) return;
            spikeyAiStatus.textContent = message;
            spikeyAiStatus.classList.toggle('is-ready', state === 'ready');
            spikeyAiStatus.classList.toggle('is-error', state === 'error');
            spikeyAiStatus.classList.toggle('is-loading', state === 'loading' || state === 'idle');
        }
        function showVoidToast(message, kind = '') {
            const el = document.getElementById('voidToast');
            if (!el) return;
            el.textContent = message;
            el.classList.remove('error', 'ok', 'visible');
            if (kind) el.classList.add(kind);
            requestAnimationFrame(() => el.classList.add('visible'));
            clearTimeout(showVoidToast._t);
            showVoidToast._t = setTimeout(() => el.classList.remove('visible'), 4200);
        }
        function updateVoidSetupBanner() {
            const banner = document.getElementById('voidSetupBanner');
            if (!banner) return;
            const localFile = location.protocol === 'file:';
            const sdk = getPuter();
            const hasAi = !!(sdk?.ai && typeof sdk.ai.chat === 'function');
            if (localFile || !hasAi) {
                banner.classList.add('visible');
            } else {
                banner.classList.remove('visible');
            }
        }
        // Puter's auth state belongs to this site/app, not merely the user's
        // separate puter.com browser tab. Read the SDK session and user together.
        const getPuter = () => window.puter || globalThis.puter || null;
        let puterAuthRefreshInFlight = false;
        let lastPuterUser = null;
        async function refreshPuterAuthState() {
            const sdk = getPuter();
            if (!sdk?.auth || typeof sdk.auth.isSignedIn !== 'function') {
                if (puterSignInBtn) {
                    puterSignInBtn.disabled = true;
                    puterSignInBtn.textContent = 'Loading Puter…';
                    puterSignInBtn.title = 'Waiting for the Puter.js SDK';
                }
                setSpikeyAiStatus(sdk ? 'Puter auth API unavailable' : 'Loading Puter.js…', sdk ? 'error' : 'loading');
                updateVoidSetupBanner();
                return false;
            }
            let signedIn = false;
            try { signedIn = sdk.auth.isSignedIn() === true; }
            catch (e) { console.warn('Puter auth status check failed:', e); }

            // isSignedIn() is authoritative. Fetch the account only after it says
            // this site has a valid Puter session; getUser() supplies the visible ID.
            let user = null;
            if (signedIn && typeof sdk.auth.getUser === 'function' && !puterAuthRefreshInFlight) {
                puterAuthRefreshInFlight = true;
                try { user = await sdk.auth.getUser(); lastPuterUser = user || lastPuterUser; }
                catch (e) { console.debug('Puter user details unavailable:', e); }
                finally { puterAuthRefreshInFlight = false; }
            }
            if (!signedIn) lastPuterUser = null;
            const account = user || lastPuterUser;
            const label = account?.username || account?.name || account?.email || account?.uuid;
            const localFile = location.protocol === 'file:';
            if (puterSignInBtn) {
                puterSignInBtn.disabled = false;
                puterSignInBtn.textContent = localFile ? 'Open via localhost' : (signedIn ? 'Puter Connected · Reconnect' : 'Connect Puter');
                puterSignInBtn.title = localFile
                    ? 'Puter authentication does not support file:// pages. Serve this HTML from http://localhost first.'
                    : signedIn
                        ? `Signed in${label ? ' as ' + String(label) : ''}. Click to reconnect or switch Puter account.`
                        : 'Connect this website to your Puter account';
                puterSignInBtn.dataset.signedIn = signedIn ? 'true' : 'false';
                puterSignInBtn.setAttribute('aria-label', signedIn ? 'Puter account connected' : 'Connect Puter account');
            }
            setSpikeyAiStatus(localFile ? 'Puter needs http://localhost' : (signedIn ? `Puter connected${label ? ' · ' + String(label).slice(0, (typeof voidLookup !== "undefined" ? voidLookup.ctLimit : 40)) : ''}` : 'Puter AI ready · sign-in on first use'), localFile ? 'error' : 'ready');
            updateVoidSetupBanner();
            return signedIn;
        }
        async function waitForPuter(timeoutMs = 15000) {
            const started = Date.now();
            // Also try reloading the script tag if Puter never appears (adblocker / CDN hiccup).
            let triedReload = false;
            while (Date.now() - started < timeoutMs) {
                const sdk = getPuter();
                if (sdk?.ai && typeof sdk.ai.chat === 'function') return sdk;
                if (!triedReload && Date.now() - started > 3500 && !sdk) {
                    triedReload = true;
                    try {
                        const existing = document.querySelector('script[src*="js.puter.com"]');
                        if (existing) {
                            const s = document.createElement('script');
                            s.src = 'https://js.puter.com/v2/?t=' + Date.now();
                            s.async = true;
                            document.head.appendChild(s);
                        }
                    } catch (_) {}
                }
                await new Promise(resolve => setTimeout(resolve, 120));
            }
            return getPuter();
        }
        // One shared Puter.js v2 gateway powers the full chat, mini chat, Nebula
        // page analysis, dashboard analyst, and every tool's Ask Spikey lookup.
        // Per Puter's docs, AI methods handle authentication automatically; the
        // explicit Connect button is optional and is only for manual account setup.
        async function spikeyPuterChat(...args) {
            if (location.protocol === 'file:') {
                const error = new Error('Open the included localhost launcher to use Puter.js from this HTML file.');
                error.code = 'unsupported_origin';
                throw error;
            }
            const sdk = await waitForPuter(15000);
            if (!sdk?.ai || typeof sdk.ai.chat !== 'function') {
                throw new Error('Puter.js v2 AI API did not load. Check your connection and reload.');
            }
            // Puter handles its own auth when an AI call is made.
            return sdk.ai.chat(...args);
        }
        async function redirectFileToLocalhost() {
            if (location.protocol !== 'file:') return false;
            const filename = decodeURIComponent(location.pathname.split('/').pop() || 'k1ng_sp1k3ys_void_reset_puter.html');
            for (let port = 8000; port <= 8010; port++) {
                try {
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), 650);
                    const response = await fetch(`http://localhost:${port}/__void_health`, {
                        cache: 'no-store', signal: controller.signal
                    });
                    clearTimeout(timer);
                    if (response.ok && (await response.text()).includes('K1NG_SPIKEY_VOID_LOCAL_SERVER')) {
                        location.replace(`http://localhost:${port}/${encodeURIComponent(filename)}`);
                        return true;
                    }
                } catch (_) { /* This port is not our local launcher. */ }
            }
            showVoidToast('Start the included Void launcher first, then click Open via localhost.', 'error');
            setSpikeyAiStatus('Waiting for localhost launcher', 'error');
            return false;
        }

        puterSignInBtn?.addEventListener('click', async () => {
            if (location.protocol === 'file:') {
                await redirectFileToLocalhost();
                return;
            }
            const sdk = await waitForPuter(10000);
            if (!sdk?.auth || typeof sdk.auth.signIn !== 'function') {
                setSpikeyAiStatus('Puter.js did not load', 'error');
                showVoidToast('Puter.js did not load. Check your connection and reload.', 'error');
                return;
            }
            const wasConnected = sdk.auth.isSignedIn?.() === true;
            puterSignInBtn.disabled = true;
            const oldLabel = puterSignInBtn.textContent;
            puterSignInBtn.textContent = 'Connecting…';
            setSpikeyAiStatus('Opening Puter sign-in…', 'loading');
            try {
                await sdk.auth.signIn(wasConnected ? { request_auth: true } : {});
                await refreshPuterAuthState();
                showVoidToast('Puter connected', 'ok');
            } catch (error) {
                const detail = formatPuterError(error);
                setSpikeyAiStatus('Puter sign-in failed', 'error');
                showVoidToast(detail || 'Puter sign-in failed', 'error');
            } finally {
                puterSignInBtn.disabled = false;
                if (puterSignInBtn.textContent === 'Connecting…') puterSignInBtn.textContent = oldLabel;
                await refreshPuterAuthState();
            }
        });

        // Refresh only at startup, after an explicit sign-in, and when returning
        // from the auth popup. No timer/polling loop and no repeated chat notices.
        window.addEventListener('focus', () => { refreshPuterAuthState(); });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshPuterAuthState(); });
        document.getElementById('voidBannerDismissBtn')?.addEventListener('click', () => {
            document.getElementById('voidSetupBanner')?.classList.remove('visible');
        });
        document.getElementById('voidBannerConnectBtn')?.addEventListener('click', () => {
            puterSignInBtn?.click();
        });
        if (location.protocol === 'file:') {
            document.getElementById('voidSetupBanner')?.classList.add('visible');
            setSpikeyAiStatus('Open through localhost for Puter', 'error');
        }
        setTimeout(() => { refreshPuterAuthState(); updateVoidSetupBanner(); }, 900);
        function modelFamily(model) {
            const id = `${model.value || ''} ${model.label || ''}`.toLowerCase();
            if (/claude|anthropic/.test(id)) return 'Claude';
            if (/gpt|openai|o[134](?:[-.]|$)/.test(id)) return 'GPT';
            if (/gemini|gemma/.test(id)) return 'Gemini';
            if (/deepseek/.test(id)) return 'DeepSeek';
            if (/grok|xai/.test(id)) return 'Grok';
            if (/llama|meta/.test(id)) return 'Llama';
            if (/mistral|mixtral|codestral/.test(id)) return 'Mistral';
            if (/qwen|qwq/.test(id)) return 'Qwen';
            if (/phi/.test(id)) return 'Phi';
            return 'More models';
        }
        function populateModelSelect(select, models, chosen) {
            if (!select) return;
            select.replaceChildren();
            const groups = new Map();
            models.forEach(model => {
                const groupName = model.category || modelFamily(model);
                if (!groups.has(groupName)) groups.set(groupName, []);
                groups.get(groupName).push(model);
            });
            for (const [groupName, entries] of groups) {
                const group = document.createElement('optgroup');
                group.label = groupName;
                entries.forEach(model => {
                    const option = document.createElement('option');
                    option.value = model.value;
                    option.textContent = model.label;
                    group.appendChild(option);
                });
                select.appendChild(group);
            }
            if (models.some(model => model.value === chosen)) select.value = chosen;
            else if (models[0]) select.value = models[0].value;
        }
        async function loadPuterModelCatalog() {
            const sdk = getPuter();
            const refreshBtn = document.getElementById('refreshAiModelsBtn');
            if (!(sdk && sdk.ai)) {
                setSpikeyAiStatus('Puter.js unavailable', 'error');
                return;
            }
            if (typeof sdk.ai.listModels !== 'function') {
                setSpikeyAiStatus('AI ready · live model list unavailable', 'ready');
                return;
            }
            if (refreshBtn) { refreshBtn.disabled = true; refreshBtn.textContent = 'Loading…'; }
            setSpikeyAiStatus('Loading live AI model catalogue…', 'loading');
            try {
                const rawModels = await sdk.ai.listModels();
                if (!Array.isArray(rawModels) || !rawModels.length) throw new Error('Puter returned an empty model catalogue.');
                const unique = new Map();
                rawModels.forEach(model => {
                    if (!model || typeof model !== 'object') return;
                    // Use neutral IDs/aliases. Provider-specific routing stays hidden from the UI.
                    const value = String(model.id || model.aliases?.[0] || '').trim();
                    if (!value || value.length > 180) return;
                    const display = String(model.name || value).trim();
                    const context = Number(model.context || model.context_length || 0);
                    const label = `${display}${context >= 1000 ? ` · ${Math.round(context / 1000)}K context` : ''}`;
                    if (!unique.has(value)) unique.set(value, { value, label, category: modelFamily({ value, label }), raw: model });
                });
                const ranked = [...unique.values()].sort((a,b) => {
                    const score = item => {
                        const id = `${item.value} ${item.label}`.toLowerCase();
                        let n = 0;
                        if (/gpt-6|gpt-5/.test(id)) n += 16;
                        if (/claude.*(opus|sonnet)/.test(id)) n += 14;
                        if (/gemini.*(pro|flash)/.test(id)) n += 13;
                        if (/deepseek.*(r1|reasoner|v3)/.test(id)) n += 12;
                        if (/grok/.test(id)) n += 11;
                        if (/coder|coding|codestral|devstral/.test(id)) n += 7;
                        if (/nano|mini|flash|haiku/.test(id)) n += 3;
                        if (/deprecated|legacy|preview-old|obsolete/.test(id)) n -= 20;
                        return n;
                    };
                    return score(b) - score(a) || a.label.localeCompare(b.label);
                });
                if (!ranked.length) throw new Error('The live catalogue contained no usable model IDs.');
                const modelName = model => `${model.value} ${model.label}`.toLowerCase();
                const chooseMatch = patterns => ranked.find(model => patterns.some(pattern => pattern.test(modelName(model))))?.value;
                modelPresets.fast = chooseMatch([/nano/, /mini/, /flash/, /haiku/]) || ranked[0].value;
                modelPresets.balanced = chooseMatch([/gpt-5(?!.*nano)/, /gpt-6/, /claude.*sonnet/, /gemini.*pro/]) || ranked[0].value;
                modelPresets.reasoning = chooseMatch([/reason/, /thinking/, /deepseek.*r1/, /o[134]([-.]|$)/, /opus/, /sonnet/, /gpt-5/, /gpt-6/]) || modelPresets.balanced;
                modelPresets.coding = chooseMatch([/codex/, /coder/, /codestral/, /devstral/, /deepseek-coder/, /qwen.*coder/]) || modelPresets.reasoning;
                modelPresets.creative = chooseMatch([/claude.*(sonnet|opus)/, /gemini/, /gpt-5/, /gpt-6/, /grok/]) || modelPresets.balanced;
                modelPresets.vision = chooseMatch([/vision/, /4o/, /gemini/, /claude.*(sonnet|opus)/, /gpt-5/, /gpt-6/, /pixtral/, /llava/, /qwen.*vl/]) || modelPresets.balanced;
                const wanted = selectedModel;
                const chosen = ranked.some(m => m.value === wanted) ? wanted : modelPresets.fast || ranked[0].value;
                populateModelSelect(fullModelSelect, ranked, chosen);
                populateModelSelect(miniModelSelect, ranked, chosen);
                syncModelSelection(chosen);
                const preset = Object.keys(modelPresets).find(key => modelPresets[key] === chosen);
                if (aiPresetSelect) aiPresetSelect.value = preset || 'balanced';
                persistActiveChatSession?.();
                setSpikeyAiStatus(`Ready · ${ranked.length} models available`, 'ready');
                const countLabel = document.getElementById('aiModelCount');
                if (countLabel) countLabel.textContent = `${ranked.length} models`;
            } catch (error) {
                const fallback = [
                    { value: 'gpt-5.4-nano', label: 'GPT-5.4 Nano · fast default', category: 'GPT' },
                    { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', category: 'Claude' },
                    { value: 'gemini-3.1-flash', label: 'Gemini 3.1 Flash', category: 'Gemini' },
                    { value: 'deepseek-chat', label: 'DeepSeek Chat', category: 'DeepSeek' }
                ];
                populateModelSelect(fullModelSelect, fallback, 'gpt-5.4-nano');
                populateModelSelect(miniModelSelect, fallback, 'gpt-5.4-nano');
                syncModelSelection('gpt-5.4-nano');
                setSpikeyAiStatus('Catalogue offline · fallback models shown', 'error');
                const countLabel = document.getElementById('aiModelCount');
                if (countLabel) countLabel.textContent = 'Offline catalogue';
                console.warn('Puter model catalogue unavailable; using fallback models:', error);
            } finally {
                if (refreshBtn) { refreshBtn.disabled = false; refreshBtn.textContent = '↻ Models'; }
            }
        }
        document.getElementById('refreshAiModelsBtn')?.addEventListener('click', loadPuterModelCatalog);

        function setActiveNav(activeBtn) {
            [navHomeBtn, navSpikeyBtn, navDdgBtn, navSettingsBtn, navSnowflakeBtn, navEmailBtn, navEmailFinderBtn, navTracerBtn, navIpIntelBtn, navOsintBtn].forEach(btn => btn && btn.classList.remove('active'));
            if (activeBtn) activeBtn.classList.add('active');
        }

        function hideAllHubOverlays() {
            spikeyOverlay.classList.remove('visible');
            ddgWindowOverlay.classList.remove('visible');
            if (settingsOverlay) settingsOverlay.classList.remove('visible');
            if (snowflakeOverlay) snowflakeOverlay.classList.remove('visible');
            if (emailOverlay) emailOverlay.classList.remove('visible');
            if (emailFinderOverlay) emailFinderOverlay.classList.remove('visible');
            if (tracerOverlay) tracerOverlay.classList.remove('visible');
            if (ipIntelOverlay) ipIntelOverlay.classList.remove('visible');
            if (osintOverlay) osintOverlay.classList.remove('visible');
        }

        function openHomeView() {
            forceCloseSidebar();
            setActiveNav(navHomeBtn);
            hideAllHubOverlays();
            miniAiBox.classList.remove('is-hidden');

            camera.position.set(-5.7, 3.4, 5.7);
            camera.up.set(0, 1, 0);
            controls.autoRotate = false;
            if (document.getElementById('voidCameraPreset')) document.getElementById('voidCameraPreset').value = 'default';
            try { localStorage.setItem('void-camera-preset', 'default'); } catch (_) {}
            controls.target.set(0, 0, 0);
            controls.update();
        }

        function dockToMiniBox() {
            forceCloseSidebar();
            setActiveNav(navHomeBtn);
            hideAllHubOverlays();
            miniAiBox.classList.remove('is-hidden');
            miniAiBox.classList.remove('is-collapsed');
            miniToggleBtn.textContent = '−';
            setTimeout(() => miniInput.focus(), 120);
        }

        function openSpikeyView() {
            forceCloseSidebar();
            setActiveNav(navSpikeyBtn);
            hideAllHubOverlays();
            spikeyOverlay.classList.add('visible');
            miniAiBox.classList.add('is-hidden');
            setTimeout(() => spikeyInput.focus(), 120);
        }

        function openSettingsView() {
            forceCloseSidebar();
            setActiveNav(navSettingsBtn);
            hideAllHubOverlays();
            if (settingsOverlay) settingsOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            renderThemeGrid(document.getElementById('themeSearchInput')?.value || '');
        }

        function openSnowflakeView() {
            forceCloseSidebar();
            setActiveNav(navSnowflakeBtn);
            hideAllHubOverlays();
            if (snowflakeOverlay) snowflakeOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            setTimeout(() => document.getElementById('snowflakeInput')?.focus(), 120);
        }

        function openEmailView() {
            forceCloseSidebar();
            setActiveNav(navEmailBtn);
            hideAllHubOverlays();
            if (emailOverlay) emailOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            setTimeout(() => document.getElementById('emailVerifyInput')?.focus(), 120);
        }

        function openEmailFinderView() {
            forceCloseSidebar();
            setActiveNav(navEmailFinderBtn);
            hideAllHubOverlays();
            emailFinderOverlay?.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            setTimeout(() => document.getElementById('emailFinderSiteInput')?.focus(), 120);
        }

        function openTracerView() {
            forceCloseSidebar();
            setActiveNav(navTracerBtn);
            hideAllHubOverlays();
            if (tracerOverlay) tracerOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            setTimeout(() => document.getElementById('tracerHeaderInput')?.focus(), 120);
        }

        function openIpIntelView() {
            forceCloseSidebar();
            setActiveNav(navIpIntelBtn);
            hideAllHubOverlays();
            if (ipIntelOverlay) ipIntelOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            setTimeout(() => document.getElementById('ipIntelInput')?.focus(), 120);
        }

        function openOsintView() {
            forceCloseSidebar();
            setActiveNav(navOsintBtn);
            hideAllHubOverlays();
            if (osintOverlay) osintOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            setTimeout(() => document.getElementById('osintHandleInput')?.focus(), 120);
        }

        function openDdgWindow() {
            forceCloseSidebar();
            setActiveNav(navDdgBtn);
            hideAllHubOverlays();
            ddgWindowOverlay.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            if (!ddgInitialized) {
                ddgInitialized = true;
                showNebulaHome();
            }
            setTimeout(() => ddgSearchInput.focus(), 120);
        }

        // Escape key closes active overlay and returns to the Void
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const anyOpen = spikeyOverlay.classList.contains('visible') ||
                    ddgWindowOverlay.classList.contains('visible') ||
                    settingsOverlay.classList.contains('visible') ||
                    snowflakeOverlay.classList.contains('visible') ||
                    emailOverlay.classList.contains('visible') ||
                    emailFinderOverlay.classList.contains('visible') ||
                    tracerOverlay.classList.contains('visible') ||
                    ipIntelOverlay.classList.contains('visible') ||
                    osintOverlay.classList.contains('visible') ||
                    document.getElementById('dashboardOverlay')?.classList.contains('visible');
                if (anyOpen) {
                    openHomeView();
                } else if (sidebarEl.classList.contains('is-open')) {
                    forceCloseSidebar();
                }
            }
        });

        navHomeBtn.addEventListener('click', openHomeView);
        closeSpikeyBtn.addEventListener('click', openHomeView);
        minimizeSpikeyBtn.addEventListener('click', dockToMiniBox);
        navSpikeyBtn.addEventListener('click', openSpikeyView);
        navDdgBtn.addEventListener('click', openDdgWindow);

        // CSINT quick actions — jump into specialized intel tools with the search box value
        function csintQuery() {
            return (document.getElementById('ddgSearchInput')?.value || '').trim();
        }
        document.getElementById('csintDnsBtn')?.addEventListener('click', () => {
            const q = csintQuery().replace(/^https?:\/\//i,'').split('/')[0];
            openDashboardView?.();
            const input = document.getElementById('dashDomainInput');
            if (input && q) input.value = q;
            if (q && typeof runDashboardDomainLookup === 'function') runDashboardDomainLookup();
        });
        document.getElementById('csintCveBtn')?.addEventListener('click', () => {
            const q = csintQuery();
            openDashboardView?.();
            const input = document.getElementById('dashCveInput');
            if (input && q) input.value = q;
            if (q && typeof runDashboardCveSearch === 'function') runDashboardCveSearch();
        });
        document.getElementById('csintIpBtn')?.addEventListener('click', () => {
            const q = csintQuery();
            openIpIntelView?.();
            const input = document.getElementById('ipIntelInput');
            if (input && q) input.value = q;
            if (typeof runIpIntelLookup === 'function') runIpIntelLookup(q || null);
        });
        document.getElementById('csintOsintBtn')?.addEventListener('click', () => {
            const q = csintQuery();
            openOsintView?.();
            const input = document.getElementById('osintHandleInput');
            if (input && q) input.value = q.replace(/^@/, '');
            if (q && typeof runPublicProfileOsint === 'function') runPublicProfileOsint(q.replace(/^@/, ''));
        });
        document.getElementById('csintEmailBtn')?.addEventListener('click', () => {
            const q = csintQuery();
            openEmailView?.();
            const input = document.getElementById('emailVerifyInput');
            if (input && q) input.value = q;
            if (q && typeof runEmailVerification === 'function') runEmailVerification();
        });

        // ── CSINT OP engine: target lock, case file, RDAP, HTTP surface, chain ──
        const CSINT_CASE_KEY = 'k1ng-spikey-void-csint-case-v1';
        let csintTarget = '';
        let csintCase = { target: '', events: [], updatedAt: 0 };
        try {
            const saved = JSON.parse(localStorage.getItem(CSINT_CASE_KEY) || 'null');
            if (saved && typeof saved === 'object') {
                csintCase = { target: String(saved.target || ''), events: Array.isArray(saved.events) ? saved.events.slice(0, 80) : [], updatedAt: Number(saved.updatedAt || 0) };
                csintTarget = csintCase.target || '';
            }
        } catch (_) {}
        function csintSaveCase() {
            try { localStorage.setItem(CSINT_CASE_KEY, JSON.stringify(csintCase)); } catch (_) {}
        }
        function csintSetTarget(t) {
            csintTarget = String(t || '').trim();
            csintCase.target = csintTarget;
            csintCase.updatedAt = Date.now();
            csintSaveCase();
            const pill = document.getElementById('csintTargetPill');
            if (pill) pill.textContent = csintTarget ? ('Target: ' + csintTarget) : 'Target: none';
            const box = document.getElementById('ddgSearchInput');
            if (box && csintTarget && !box.value.trim()) box.value = csintTarget;
        }
        function csintLog(tool, summary, detail) {
            if (typeof voidLookup !== 'undefined' && voidLookup.autoCaseLog === false) return;
            csintCase.events.unshift({ ts: Date.now(), tool: String(tool).slice(0,40), summary: String(summary).slice(0,200), detail: String(detail || '').slice(0,12000) });
            csintCase.events = csintCase.events.slice(0, 80);
            csintCase.updatedAt = Date.now();
            csintSaveCase();
        }
        function csintShowOps(htmlOrText, asHtml) {
            const out = document.getElementById('csintOpsOutput');
            if (!out) return;
            out.style.display = 'flex';
            out.innerHTML = '';
            const card = document.createElement('div');
            card.className = 'ddg-result-card';
            if (asHtml) card.innerHTML = htmlOrText;
            else {
                const pre = document.createElement('pre');
                pre.style.cssText = 'margin:0;white-space:pre-wrap;font-size:12px;line-height:1.45;color:#f3e8ff;';
                pre.textContent = htmlOrText;
                card.appendChild(pre);
            }
            out.appendChild(card);
        }
        function csintNormalizeDomain(raw) {
            let h = String(raw || '').trim().toLowerCase();
            h = h.replace(/^https?:\/\//i,'').split('/')[0].split(':')[0].replace(/\.$/,'');
            if (!h || h.length > 253) throw new Error('Enter a valid domain.');
            if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(h)) throw new Error('Invalid domain name.');
            return h;
        }
        async function csintRdapLookup(query) {
            const q = String(query || csintQuery() || csintTarget).trim();
            if (!q) { csintShowOps('Enter a domain or IP for RDAP.'); return; }
            csintShowOps('Querying RDAP for ' + q + '…');
            try {
                let url;
                if (isValidIpAddress(q)) url = 'https://rdap.org/ip/' + encodeURIComponent(q);
                else url = 'https://rdap.org/domain/' + encodeURIComponent(csintNormalizeDomain(q));
                const res = await fetchWithTimeout(url, { headers: { Accept: 'application/rdap+json, application/json' } }, 9000);
                if (!res.ok) throw new Error('RDAP HTTP ' + res.status);
                const data = await res.json();
                const lines = [];
                lines.push('RDAP · ' + q);
                lines.push('Type: ' + (data.objectClassName || data.type || '—'));
                lines.push('Handle: ' + (data.handle || '—'));
                lines.push('Name: ' + (data.ldhName || data.name || '—'));
                if (data.status) lines.push('Status: ' + [].concat(data.status).join(', '));
                (data.nameservers || []).slice(0, 12).forEach(ns => lines.push('NS: ' + (ns.ldhName || ns.unicodeName || JSON.stringify(ns))));
                (data.entities || []).slice(0, 8).forEach(ent => {
                    const roles = (ent.roles || []).join('/');
                    const vcard = ent.vcardArray && Array.isArray(ent.vcardArray[1]) ? ent.vcardArray[1] : [];
                    const fn = vcard.find(x => x[0] === 'fn');
                    const email = vcard.find(x => x[0] === 'email');
                    lines.push('Entity [' + roles + ']: ' + ((fn && fn[3]) || ent.handle || '—') + (email && email[3] ? ' <' + email[3] + '>' : ''));
                });
                if (data.events) data.events.slice(0, 8).forEach(ev => lines.push((ev.eventAction || 'event') + ': ' + (ev.eventDate || '')));
                if (data.cidr0_cidrs) lines.push('CIDRs: ' + data.cidr0_cidrs.map(c => (c.v4prefix || c.v6prefix) + '/' + c.length).join(', '));
                if (data.startAddress) lines.push('Start: ' + data.startAddress + '  End: ' + (data.endAddress || ''));
                const report = lines.join('\n');
                csintShowOps(report);
                csintLog('RDAP', q, report);
                csintSetTarget(q);
            } catch (err) {
                csintShowOps('RDAP failed: ' + (err?.message || err) + '\nPublic RDAP may be rate-limited or unavailable for this object.');
            }
        }
        async function csintHttpSurface(query) {
            let host = String(query || csintQuery() || csintTarget).trim();
            if (!host) { csintShowOps('Enter a domain or URL for HTTP surface.'); return; }
            if (!/^https?:\/\//i.test(host)) host = 'https://' + host.replace(/\/$/, '');
            csintShowOps('Probing HTTP surface for ' + host + '…');
            try {
                const res = await fetchWithTimeout(host, { method: 'GET', mode: 'cors', redirect: 'follow' }, 8000);
                const headers = {};
                res.headers.forEach((v, k) => { headers[k] = v; });
                const interesting = ['server','content-type','strict-transport-security','content-security-policy','x-frame-options','x-content-type-options','referrer-policy','permissions-policy','access-control-allow-origin','cf-ray','x-powered-by'];
                const lines = [
                    'HTTP Surface · ' + host,
                    'Final URL: ' + (res.url || host),
                    'Status: ' + res.status + ' ' + (res.statusText || ''),
                    'Redirected: ' + (res.redirected ? 'yes' : 'no'),
                    ''
                ];
                interesting.forEach(h => {
                    const val = res.headers.get(h);
                    lines.push(h + ': ' + (val || '(not visible / missing)'));
                });
                lines.push('', 'Note: Browsers hide many headers cross-origin (CORS). Missing ≠ absent on server.');
                const report = lines.join('\n');
                csintShowOps(report);
                csintLog('HTTP Surface', host, report);
                try { csintSetTarget(new URL(res.url || host).hostname); } catch (_) {}
            } catch (err) {
                csintShowOps('HTTP surface failed: ' + (err?.message || err) + '\nOften blocked by CORS. Try Open Tab ↗ for manual review.');
            }
        }
        async function csintSubdomainChain(query) {
            let domain;
            try { domain = csintNormalizeDomain(query || csintQuery() || csintTarget); }
            catch (e) { csintShowOps(e.message); return; }
            csintShowOps('CT subdomain chain for ' + domain + '…');
            try {
                const names = typeof fetchCertificateTransparency === 'function' ? await fetchCertificateTransparency(domain) : [];
                const sample = names.slice(0, (typeof voidLookup !== "undefined" ? voidLookup.chainLimit : 15));
                const resolved = [];
                for (const name of sample) {
                    try {
                        const dns = await queryCloudflareDns(name, 'A');
                        const a = (dns?.Answer || []).filter(r => r.type === 1).map(r => r.data).filter(isValidIpv4);
                        resolved.push({ name, a: a.slice(0, 3) });
                    } catch (_) {
                        resolved.push({ name, a: [] });
                    }
                }
                const lines = [
                    'Subdomain chain · ' + domain,
                    'CT names found: ' + names.length,
                    'Resolved sample: ' + sample.length,
                    ''
                ];
                resolved.forEach(r => lines.push(r.name + ' → ' + (r.a.join(', ') || 'no A record')));
                if (names.length > sample.length) lines.push('', '… ' + (names.length - sample.length) + ' more CT names not resolved in this pass');
                const report = lines.join('\n');
                csintShowOps(report);
                csintLog('Subdomain Chain', domain, report);
                csintSetTarget(domain);
            } catch (err) {
                csintShowOps('Chain failed: ' + (err?.message || err));
            }
        }
        function csintShowCase() {
            const lines = [
                'CSINT Case File',
                'Target: ' + (csintCase.target || 'none'),
                'Updated: ' + (csintCase.updatedAt ? new Date(csintCase.updatedAt).toLocaleString() : '—'),
                'Events: ' + csintCase.events.length,
                ''
            ];
            csintCase.events.slice(0, 20).forEach((ev, i) => {
                lines.push((i + 1) + '. [' + new Date(ev.ts).toLocaleString() + '] ' + ev.tool + ' — ' + ev.summary);
            });
            if (!csintCase.events.length) lines.push('No events yet. Run RDAP, HTTP Surface, DNS+CT, or Subdomain Chain.');
            csintShowOps(lines.join('\n'));
        }
        document.getElementById('csintRdapBtn')?.addEventListener('click', () => csintRdapLookup());
        document.getElementById('csintHttpBtn')?.addEventListener('click', () => csintHttpSurface());
        document.getElementById('csintChainBtn')?.addEventListener('click', () => csintSubdomainChain());
        document.getElementById('csintLockBtn')?.addEventListener('click', () => {
            const q = csintQuery() || csintTarget;
            if (!q) { csintShowOps('Type a domain, IP, or handle first, then Lock Target.'); return; }
            csintSetTarget(q);
            csintShowOps('Target locked: ' + q + '\nOther tools will prefer this target when their inputs are empty.');
            csintLog('Target Lock', q, 'Locked investigation target');
        });
        document.getElementById('csintCaseBtn')?.addEventListener('click', csintShowCase);
        document.getElementById('csintGoogleBtn')?.addEventListener('click', () => {
            const q = (typeof csintQuery === 'function' ? csintQuery() : '') || (document.getElementById('ddgSearchInput')?.value || '').trim() || (typeof csintTarget !== 'undefined' ? csintTarget : '');
            if (!q) {
                window.open('https://www.google.com/', '_blank', 'noopener,noreferrer');
                return;
            }
            openInGoogle(q);
        });
        // refresh pill on load
        csintSetTarget(csintTarget);



        if (navSettingsBtn) navSettingsBtn.addEventListener('click', openSettingsView);
        if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', openHomeView);
        if (navSnowflakeBtn) navSnowflakeBtn.addEventListener('click', openSnowflakeView);
        if (closeSnowflakeBtn) closeSnowflakeBtn.addEventListener('click', openHomeView);
        if (navEmailBtn) navEmailBtn.addEventListener('click', openEmailView);
        if (navEmailFinderBtn) navEmailFinderBtn.addEventListener('click', openEmailFinderView);
        if (closeEmailBtn) closeEmailBtn.addEventListener('click', openHomeView);
        if (navTracerBtn) navTracerBtn.addEventListener('click', openTracerView);
        if (closeTracerBtn) closeTracerBtn.addEventListener('click', openHomeView);
        if (navIpIntelBtn) navIpIntelBtn.addEventListener('click', openIpIntelView);
        if (closeIpIntelBtn) closeIpIntelBtn.addEventListener('click', openHomeView);
        if (navOsintBtn) navOsintBtn.addEventListener('click', openOsintView);
        if (closeOsintBtn) closeOsintBtn.addEventListener('click', openHomeView);

        // ── Public Profile OSINT (Public Developer & Social APIs) ────────
        const copyAllOsintBtn = document.getElementById('copyAllOsintBtn');
        let lastOsintReportText = '';

        if (copyAllOsintBtn) {
            copyAllOsintBtn.addEventListener('click', () => {
                if (!lastOsintReportText) return;
                const markCopied = () => {
                    copyAllOsintBtn.textContent = 'Copied All!';
                    setTimeout(() => { copyAllOsintBtn.textContent = 'Copy All'; }, 1500);
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(lastOsintReportText).then(markCopied).catch(() => {
                        fallbackCopy(lastOsintReportText);
                        markCopied();
                    });
                } else {
                    fallbackCopy(lastOsintReportText);
                    markCopied();
                }
            });
        }

        function normalizeOsintHandle(raw) {
            let s = String(raw || '').trim();
            if (!s) return '';
            if (s.includes('@') && !s.startsWith('@') && !s.includes('/')) {
                return s.split('@')[0].trim();
            }
            s = s.replace(/^https?:\/\/(www\.)?/i, '');
            const urlMatch = s.match(/^(?:github\.com|gitlab\.com|keybase\.io|reddit\.com\/u(?:ser)?|x\.com|twitter\.com|npmjs\.com\/~|tiktok\.com\/@?|roblox\.com\/users\/|twitch\.tv|youtube\.com\/@?|instagram\.com|chess\.com\/member|lichess\.org\/@|scratch\.mit\.edu\/users|bsky\.app\/profile|linktr\.ee)\/([^/?#]+)/i);
            if (urlMatch) {
                s = urlMatch[1];
            } else if (s.includes('/')) {
                const parts = s.split('/').filter(Boolean);
                s = parts[parts.length - 1] || s;
            }
            return s.replace(/^@+/, '').trim();
        }

        function extractEmailsFromText(text) {
            if (!text) return [];
            const matches = String(text).match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
            return matches.filter(e => !e.endsWith('@users.noreply.github.com'));
        }

        function extractUrlsFromText(text) {
            if (!text) return [];
            const matches = String(text).match(/https?:\/\/[^\s"'<>()]+/gi) || [];
            return Array.from(new Set(matches.map(u => u.replace(/[.,;:!?]+$/, ''))));
        }

        function extractCrossHandlesFromText(text) {
            if (!text) return [];
            const found = new Set();
            const patterns = [
                /(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]{1,30})/gi,
                /instagram\.com\/([a-zA-Z0-9_.]{1,30})/gi,
                /tiktok\.com\/@([a-zA-Z0-9_.]{1,30})/gi,
                /youtube\.com\/@([a-zA-Z0-9_.-]{1,40})/gi,
                /twitch\.tv\/([a-zA-Z0-9_]{1,30})/gi,
                /github\.com\/([a-zA-Z0-9-]{1,39})/gi,
                /discord(?:\.gg|\.com\/invite)\/([a-zA-Z0-9-]{2,32})/gi,
                /t\.me\/([a-zA-Z0-9_]{3,32})/gi
            ];
            for (const rx of patterns) {
                let m;
                while ((m = rx.exec(String(text))) !== null) {
                    found.add(m[0]);
                }
            }
            return Array.from(found);
        }

        async function sha256Hex(str) {
            const buf = new TextEncoder().encode(str.trim().toLowerCase());
            const hash = await crypto.subtle.digest('SHA-256', buf);
            return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
        }

        const PUBLIC_PLATFORM_DIRECTORY = [
            ['Roblox', (h) => `https://www.roblox.com/search/users?keyword=${encodeURIComponent(h)}`],
            ['TikTok', (h) => `https://www.tiktok.com/@${encodeURIComponent(h)}`],
            ['YouTube', (h) => `https://www.youtube.com/@${encodeURIComponent(h)}`],
            ['Twitch', (h) => `https://www.twitch.tv/${encodeURIComponent(h)}`],
            ['X / Twitter', (h) => `https://x.com/${encodeURIComponent(h)}`],
            ['Instagram', (h) => `https://www.instagram.com/${encodeURIComponent(h)}/`],
            ['Steam', (h) => `https://steamcommunity.com/id/${encodeURIComponent(h)}`],
            ['GitHub', (h) => `https://github.com/${encodeURIComponent(h)}`],
            ['Reddit', (h) => `https://www.reddit.com/user/${encodeURIComponent(h)}`],
            ['Bluesky', (h) => `https://bsky.app/profile/${encodeURIComponent(h.includes('.') ? h : `${h}.bsky.social`)}`],
            ['Pinterest', (h) => `https://www.pinterest.com/${encodeURIComponent(h)}/`],
            ['SoundCloud', (h) => `https://soundcloud.com/${encodeURIComponent(h)}`],
            ['Spotify', (h) => `https://open.spotify.com/search/${encodeURIComponent(h)}/users`],
            ['Linktree', (h) => `https://linktr.ee/${encodeURIComponent(h)}`],
            ['GitLab', (h) => `https://gitlab.com/${encodeURIComponent(h)}`],
            ['Chess.com', (h) => `https://www.chess.com/member/${encodeURIComponent(h)}`],
            ['Lichess', (h) => `https://lichess.org/@/${encodeURIComponent(h)}`],
            ['Scratch', (h) => `https://scratch.mit.edu/users/${encodeURIComponent(h)}/`],
            ['Roblox DevForum', (h) => `https://devforum.roblox.com/u/${encodeURIComponent(h)}`],
            ['Medium', (h) => `https://medium.com/@${encodeURIComponent(h)}`],
            ['DeviantArt', (h) => `https://www.deviantart.com/${encodeURIComponent(h)}`],
            ['Vimeo', (h) => `https://vimeo.com/${encodeURIComponent(h)}`],
            ['Keybase', (h) => `https://keybase.io/${encodeURIComponent(h)}`],
            ['NPM', (h) => `https://www.npmjs.com/~${encodeURIComponent(h)}`],
            ['PyPI', (h) => `https://pypi.org/user/${encodeURIComponent(h)}/`],
            ['Docker Hub', (h) => `https://hub.docker.com/u/${encodeURIComponent(h)}`]
        ];

        async function runPublicProfileOsint(forcedQuery = null) {
            const input = document.getElementById('osintHandleInput');
            const results = document.getElementById('osintResults');
            if (!input || !results) return;

            const rawInput = (forcedQuery !== null ? forcedQuery : input.value).trim();
            if (forcedQuery !== null) input.value = forcedQuery;

            const handle = normalizeOsintHandle(rawInput);
            const rawEmailInput = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawInput) ? rawInput.toLowerCase() : '';

            results.innerHTML = '';
            lastOsintReportText = '';
            if (copyAllOsintBtn) copyAllOsintBtn.disabled = true;

            if (!handle || !/^[a-zA-Z0-9._-]{1,64}$/.test(handle)) {
                results.appendChild(renderSnowflakeCard('Invalid Target', 'Enter a valid public username, email, or profile URL.'));
                return;
            }

            const head = document.createElement('div');
            head.className = 'ddg-result-card';
            head.style.gridColumn = '1 / -1';

            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:14px;align-items:center;flex-wrap:wrap;';

            const avatarImg = document.createElement('img');
            avatarImg.width = 72;
            avatarImg.height = 72;
            avatarImg.alt = 'Extracted Avatar';
            avatarImg.style.cssText = 'border-radius:50%;border:2px solid var(--glass-border);background:rgba(0,0,0,0.3);object-fit:cover;display:none;';

            const metaCol = document.createElement('div');
            metaCol.style.cssText = 'flex:1;min-width:210px;';

            const titleEl = document.createElement('div');
            titleEl.style.cssText = 'font-size:18px;font-weight:700;color:#faf5ff;';
            titleEl.textContent = `@${handle}`;

            const subEl = document.createElement('div');
            subEl.className = 'ddg-result-url';
            subEl.style.margin = '4px 0 8px 0';
            subEl.textContent = 'Checking 19+ public profile APIs and developer communities…';

            const badgeRow = document.createElement('div');
            badgeRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;';

            const statusPill = document.createElement('span');
            statusPill.className = 'sf-badge-pill source';
            statusPill.textContent = 'Deep Extracting…';
            badgeRow.appendChild(statusPill);

            metaCol.appendChild(titleEl);
            metaCol.appendChild(subEl);
            metaCol.appendChild(badgeRow);
            row.appendChild(avatarImg);
            row.appendChild(metaCol);
            head.appendChild(row);
            results.appendChild(head);

            const foundEmails = new Set();
            if (rawEmailInput) foundEmails.add(rawEmailInput);
            const extractedUrls = new Set();
            const crossHandles = new Set();
            const exactIds = [];
            const publicRecords = [];
            const foundPlatforms = [];
            const discoveredAliases = new Set([handle]);
            let primaryAvatar = '';
            let primaryDisplayName = '';

            const ingestBioAndLinks = (text) => {
                if (!text) return;
                extractEmailsFromText(text).forEach(e => foundEmails.add(e));
                extractUrlsFromText(text).forEach(u => extractedUrls.add(u));
                extractCrossHandlesFromText(text).forEach(ch => crossHandles.add(ch));
            };

            const bskyHandle = rawInput.includes('.') && !rawInput.includes('/') && !rawInput.includes('@')
                ? rawInput
                : `${handle}.bsky.social`;

            const [
                robloxRes,
                tiktokRes,
                ghUser,
                ghEvents,
                ghRepos,
                glUser,
                kbUser,
                rdUser,
                hnUser,
                npmUser,
                chessRes,
                lichessRes,
                scratchRes,
                devforumRes,
                bskyRes,
                mastodonRes,
                codebergRes,
                huggingFaceRes,
                devtoRes
            ] = await Promise.allSettled([
                fetchWithTimeout('https://users.roblox.com/v1/usernames/users', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ usernames: [handle], excludeBannedUsers: false })
                }, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/@${handle}`)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(handle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(handle)}/events/public?per_page=30`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://api.github.com/users/${encodeURIComponent(handle)}/repos?sort=updated&per_page=10`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://gitlab.com/api/v4/users?username=${encodeURIComponent(handle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://keybase.io/_/api/1.0/user/lookup.json?usernames=${encodeURIComponent(handle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://www.reddit.com/user/${encodeURIComponent(handle)}/about.json`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://hacker-news.firebaseio.com/v0/user/${encodeURIComponent(handle)}.json`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://registry.npmjs.org/-/v1/search?text=maintainer:${encodeURIComponent(handle)}&size=10`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://api.chess.com/pub/player/${encodeURIComponent(handle.toLowerCase())}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://lichess.org/api/user/${encodeURIComponent(handle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://api.scratch.mit.edu/users/${encodeURIComponent(handle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://devforum.roblox.com/u/${encodeURIComponent(handle)}.json`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(bskyHandle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://mastodon.social/api/v1/accounts/lookup?acct=${encodeURIComponent(handle)}`, {}, 6500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://codeberg.org/api/v1/users/${encodeURIComponent(handle)}`, { headers: { Accept: 'application/json' } }, 7000).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://huggingface.co/api/users/${encodeURIComponent(handle)}`, { headers: { Accept: 'application/json' } }, 7000).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://dev.to/api/users/by_username?url=${encodeURIComponent(handle)}`, { headers: { Accept: 'application/json' } }, 7000).then(r => r.ok ? r.json() : null)
            ]);

            const apiStatusEntries = [
                ['Roblox', robloxRes], ['TikTok', tiktokRes], ['GitHub User', ghUser], ['GitHub Events', ghEvents],
                ['GitHub Repos', ghRepos], ['GitLab', glUser], ['Keybase', kbUser], ['Reddit', rdUser],
                ['Hacker News', hnUser], ['NPM', npmUser], ['Chess.com', chessRes], ['Lichess', lichessRes],
                ['Scratch', scratchRes], ['Roblox DevForum', devforumRes], ['Bluesky', bskyRes], ['Mastodon', mastodonRes],
                ['Codeberg', codebergRes], ['Hugging Face', huggingFaceRes], ['DEV Community', devtoRes]
            ];
            const apiStatusCard = document.createElement('div');
            apiStatusCard.className = 'ddg-result-card'; apiStatusCard.style.gridColumn = '1 / -1';
            const apiStatusTitle = document.createElement('div'); apiStatusTitle.className = 'ddg-result-url';
            apiStatusTitle.textContent = 'Public API response matrix · green = responded (match not guaranteed)';
            apiStatusCard.appendChild(apiStatusTitle);
            const apiStatusRow = document.createElement('div'); apiStatusRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;';
            apiStatusEntries.forEach(([name, result]) => {
                const pill = document.createElement('span');
                pill.className = `sf-badge-pill ${result.status === 'rejected' ? 'warn' : (result.value ? 'ok' : 'source')}`;
                pill.textContent = `${name}: ${result.status === 'rejected' ? 'CORS / timeout' : (result.value ? 'Responded' : 'No match / HTTP non-success')}`;
                pill.title = result.status === 'rejected' ? String(result.reason?.message || result.reason || 'Request failed') : 'An API response does not confirm a matching account.';
                apiStatusRow.appendChild(pill);
            });
            apiStatusCard.appendChild(apiStatusRow);
            results.appendChild(apiStatusCard);

            // 1. Roblox Exact Extraction
            if (robloxRes.status === 'fulfilled' && Array.isArray(robloxRes.value?.data) && robloxRes.value.data.length > 0) {
                const rb = robloxRes.value.data[0];
                const rbUrl = `https://www.roblox.com/users/${rb.id}/profile`;
                foundPlatforms.push(['Roblox', rbUrl]);
                exactIds.push(`Roblox ID: ${rb.id}`);
                discoveredAliases.add(rb.name);
                if (!primaryDisplayName && rb.displayName) primaryDisplayName = rb.displayName;

                let rbLines = [
                    `Exact Username: ${rb.name}`,
                    `Display Name: ${rb.displayName}`,
                    `Exact Numeric ID: ${rb.id}`,
                    `Verified Badge: ${rb.hasVerifiedBadge ? 'Yes ✓' : 'No'}`,
                    `Profile URL: ${rbUrl}`
                ];

                try {
                    const [rbProfile, rbThumb, rbPresence, rbFriends, rbFollowers] = await Promise.allSettled([
                        fetchWithTimeout(`https://users.roblox.com/v1/users/${rb.id}`, {}, 5500).then(r => r.ok ? r.json() : null),
                        fetchWithTimeout(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${rb.id}&size=150x150&format=Png&isCircular=false`, {}, 5500).then(r => r.ok ? r.json() : null),
                        fetchWithTimeout('https://presence.roblox.com/v1/presence/users', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ userIds: [rb.id] })
                        }, 5500).then(r => r.ok ? r.json() : null),
                        fetchWithTimeout(`https://friends.roblox.com/v1/users/${rb.id}/friends/count`, {}, 5500).then(r => r.ok ? r.json() : null),
                        fetchWithTimeout(`https://friends.roblox.com/v1/users/${rb.id}/followers/count`, {}, 5500).then(r => r.ok ? r.json() : null)
                    ]);

                    if (rbThumb.status === 'fulfilled' && rbThumb.value?.data?.[0]?.imageUrl && !primaryAvatar) {
                        primaryAvatar = rbThumb.value.data[0].imageUrl;
                    }
                    if (rbProfile.status === 'fulfilled' && rbProfile.value) {
                        const p = rbProfile.value;
                        if (p.created) rbLines.push(`Exact Created Date: ${new Date(p.created).toUTCString()}`);
                        rbLines.push(`Account Status: ${p.isBanned ? 'BANNED' : 'Active'}`);
                        if (p.externalAppDisplayName) rbLines.push(`External App Name: ${p.externalAppDisplayName}`);
                        if (p.description) {
                            ingestBioAndLinks(p.description);
                            publicRecords.push(['Roblox Exact Bio', p.description]);
                        }
                    }
                    if (rbPresence.status === 'fulfilled' && rbPresence.value?.userPresences?.[0]) {
                        const pr = rbPresence.value.userPresences[0];
                        const stateMap = ['Offline', 'Online (Website)', 'In-Game', 'In Studio'];
                        rbLines.push(`Live Presence: ${stateMap[pr.userPresenceType] || 'Unknown'}${pr.lastLocation ? ` (${pr.lastLocation})` : ''}`);
                        if (pr.lastOnline) rbLines.push(`Last Online: ${new Date(pr.lastOnline).toUTCString()}`);
                    }
                    const fCount = rbFriends.status === 'fulfilled' ? rbFriends.value?.count : null;
                    const folCount = rbFollowers.status === 'fulfilled' ? rbFollowers.value?.count : null;
                    if (fCount !== null || folCount !== null) {
                        rbLines.push(`Social Graph: ${fCount ?? '?'} friends · ${folCount ?? '?'} followers`);
                    }
                } catch (_) {}

                publicRecords.push(['Roblox Exact Profile', rbLines.join('\n')]);
            }

            // 2. Roblox DevForum Exact Extraction
            if (devforumRes.status === 'fulfilled' && devforumRes.value?.user) {
                const df = devforumRes.value.user;
                const dfUrl = `https://devforum.roblox.com/u/${encodeURIComponent(df.username)}`;
                foundPlatforms.push(['Roblox DevForum', dfUrl]);
                exactIds.push(`DevForum ID: ${df.id}`);
                const dfLines = [
                    `Username: ${df.username} (ID: ${df.id})`,
                    `Trust Level: ${df.trust_level ?? '—'} · Title: ${df.title || 'None'}`,
                    df.created_at ? `Joined: ${new Date(df.created_at).toUTCString()}` : null,
                    df.last_seen_at ? `Last Seen: ${new Date(df.last_seen_at).toUTCString()}` : null,
                    df.website ? `Website: ${df.website}` : null
                ].filter(Boolean);
                if (df.website) extractedUrls.add(df.website);
                if (df.bio_raw) {
                    ingestBioAndLinks(df.bio_raw);
                    publicRecords.push(['Roblox DevForum Bio', df.bio_raw]);
                }
                publicRecords.push(['Roblox DevForum Exact', dfLines.join('\n')]);
            }

            // 3. TikTok Exact oEmbed Extraction
            if (tiktokRes.status === 'fulfilled' && tiktokRes.value?.author_name) {
                const tt = tiktokRes.value;
                const ttUrl = tt.author_url || `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
                foundPlatforms.push(['TikTok', ttUrl]);
                if (!primaryDisplayName && tt.author_name) primaryDisplayName = tt.author_name;
                if (!primaryAvatar && tt.thumbnail_url) primaryAvatar = tt.thumbnail_url;
                if (tt.author_unique_id) discoveredAliases.add(tt.author_unique_id);
                publicRecords.push(['TikTok Exact Profile', [
                    `Display Name: ${tt.author_name}`,
                    `Exact Unique Handle: @${tt.author_unique_id || handle}`,
                    `Profile URL: ${ttUrl}`
                ].join('\n')]);
            }

            // 4. GitHub Deep Exact Extraction (Profile + Repos + Push Commit Emails)
            if (ghUser.status === 'fulfilled' && ghUser.value?.login) {
                const u = ghUser.value;
                foundPlatforms.push(['GitHub', u.html_url]);
                exactIds.push(`GitHub ID: ${u.id}`);
                discoveredAliases.add(u.login);
                if (!primaryAvatar && u.avatar_url) primaryAvatar = u.avatar_url;
                if (!primaryDisplayName && u.name) primaryDisplayName = u.name;
                if (u.email) foundEmails.add(u.email);
                if (u.blog) extractedUrls.add(u.blog.startsWith('http') ? u.blog : `https://${u.blog}`);
                if (u.twitter_username) {
                    crossHandles.add(`x.com/${u.twitter_username}`);
                    discoveredAliases.add(u.twitter_username);
                }
                ingestBioAndLinks(u.bio);

                publicRecords.push(['GitHub Exact Profile', [
                    `Login: @${u.login} (Numeric ID: ${u.id})`,
                    `Name: ${u.name || '—'} · Type: ${u.type}`,
                    u.company ? `Company: ${u.company}` : null,
                    u.location ? `Location: ${u.location}` : null,
                    u.blog ? `Website: ${u.blog}` : null,
                    u.twitter_username ? `Linked X/Twitter: @${u.twitter_username}` : null,
                    `Repos: ${u.public_repos} · Gists: ${u.public_gists} · Followers: ${u.followers} · Following: ${u.following}`,
                    `Exact Created: ${new Date(u.created_at).toUTCString()}`,
                    `Last Updated: ${new Date(u.updated_at).toUTCString()}`
                ].filter(Boolean).join('\n')]);
                if (u.bio) publicRecords.push(['GitHub Exact Bio', u.bio]);
            }

            const commitAuthors = new Set();
            if (ghEvents.status === 'fulfilled' && Array.isArray(ghEvents.value)) {
                for (const ev of ghEvents.value) {
                    const commits = ev?.payload?.commits;
                    if (Array.isArray(commits)) {
                        for (const c of commits) {
                            const em = c?.author?.email;
                            const nm = c?.author?.name;
                            if (em && !em.endsWith('@users.noreply.github.com')) {
                                foundEmails.add(em);
                                if (nm) commitAuthors.add(`${nm} <${em}>`);
                            }
                        }
                    }
                }
            }
            if (commitAuthors.size > 0) {
                publicRecords.push(['GitHub Commit Author Signatures', Array.from(commitAuthors).join('\n')]);
            }
            if (ghRepos.status === 'fulfilled' && Array.isArray(ghRepos.value) && ghRepos.value.length > 0) {
                const repoList = ghRepos.value.slice(0, 6).map(r => `${r.name} (★${r.stargazers_count}${r.language ? ` · ${r.language}` : ''})`).join(', ');
                publicRecords.push(['GitHub Top Public Repos', repoList]);
            }

            // 5. GitLab Exact Extraction
            if (glUser.status === 'fulfilled' && Array.isArray(glUser.value) && glUser.value.length > 0) {
                const g = glUser.value[0];
                foundPlatforms.push(['GitLab', g.web_url]);
                exactIds.push(`GitLab ID: ${g.id}`);
                if (!primaryAvatar && g.avatar_url) primaryAvatar = g.avatar_url;
                if (!primaryDisplayName && g.name) primaryDisplayName = g.name;
                if (g.public_email) foundEmails.add(g.public_email);
                if (g.website_url) extractedUrls.add(g.website_url);
                ingestBioAndLinks(g.bio);
                publicRecords.push(['GitLab Exact Profile', [
                    `Username: @${g.username} (ID: ${g.id})`,
                    `Name: ${g.name || '—'} · State: ${g.state}`,
                    g.organization ? `Organization: ${g.organization}` : null,
                    g.location ? `Location: ${g.location}` : null,
                    g.created_at ? `Created: ${new Date(g.created_at).toUTCString()}` : null
                ].filter(Boolean).join('\n')]);
            }

            // 6. Keybase Exact Cryptographic Proofs
            if (kbUser.status === 'fulfilled' && Array.isArray(kbUser.value?.them) && kbUser.value.them[0]) {
                const kb = kbUser.value.them[0];
                const kbUrl = `https://keybase.io/${encodeURIComponent(handle)}`;
                foundPlatforms.push(['Keybase', kbUrl]);
                if (kb.id) exactIds.push(`Keybase UID: ${kb.id}`);
                const kbAvatar = kb?.pictures?.primary?.url;
                if (!primaryAvatar && kbAvatar) primaryAvatar = kbAvatar;
                const fullName = kb?.profile?.full_name;
                if (!primaryDisplayName && fullName) primaryDisplayName = fullName;
                if (kb?.profile?.bio) {
                    ingestBioAndLinks(kb.profile.bio);
                    publicRecords.push(['Keybase Bio', kb.profile.bio]);
                }
                const proofs = kb?.proofs_summary?.all;
                if (Array.isArray(proofs) && proofs.length > 0) {
                    const proofList = proofs.map(p => `${p.proof_type}: ${p.nametag} (${p.service_url || ''})`).join('\n');
                    proofs.forEach(p => {
                        if (p.service_url) extractedUrls.add(p.service_url);
                        if (p.nametag) discoveredAliases.add(p.nametag);
                    });
                    publicRecords.push(['Keybase Verified Identity Proofs', proofList]);
                }
            }

            // 7. Reddit Exact Extraction
            if (rdUser.status === 'fulfilled' && rdUser.value?.data?.name) {
                const r = rdUser.value.data;
                const rdUrl = `https://www.reddit.com/user/${encodeURIComponent(r.name)}`;
                foundPlatforms.push(['Reddit', rdUrl]);
                exactIds.push(`Reddit ID: t2_${r.id}`);
                if (!primaryAvatar && r.icon_img) primaryAvatar = r.icon_img.split('?')[0];
                const subDesc = r?.subreddit?.public_description || '';
                ingestBioAndLinks(subDesc);
                publicRecords.push(['Reddit Exact Profile', [
                    `Username: u/${r.name} (ID: t2_${r.id})`,
                    `Total Karma: ${(r.total_karma ?? (r.link_karma + r.comment_karma)).toLocaleString()} (Post: ${r.link_karma} · Comment: ${r.comment_karma})`,
                    `Verified Email Flag: ${r.has_verified_email ? 'Yes' : 'No'} · Mod: ${r.is_mod ? 'Yes' : 'No'}`,
                    `Exact Created: ${new Date(r.created_utc * 1000).toUTCString()}`
                ].join('\n')]);
                if (subDesc) publicRecords.push(['Reddit Bio', subDesc]);
            }

            // 8. HackerNews Exact Extraction
            if (hnUser.status === 'fulfilled' && hnUser.value?.id) {
                const h = hnUser.value;
                const hnUrl = `https://news.ycombinator.com/user?id=${encodeURIComponent(h.id)}`;
                foundPlatforms.push(['HackerNews', hnUrl]);
                if (h.about) {
                    const parser = new DOMParser();
                    const cleanAbout = parser.parseFromString(h.about, 'text/html').body.textContent || '';
                    ingestBioAndLinks(cleanAbout);
                    publicRecords.push(['HackerNews About', cleanAbout.slice(0, 500)]);
                }
                publicRecords.push(['HackerNews Exact', `ID: ${h.id} · Karma: ${h.karma} · Created: ${new Date(h.created * 1000).toUTCString()}`]);
            }

            // 9. NPM Exact Maintainer & Email Extraction
            if (npmUser.status === 'fulfilled' && Array.isArray(npmUser.value?.objects) && npmUser.value.objects.length > 0) {
                const npmUrl = `https://www.npmjs.com/~${encodeURIComponent(handle)}`;
                foundPlatforms.push(['NPM', npmUrl]);
                const pkgs = [];
                for (const obj of npmUser.value.objects) {
                    const pkg = obj?.package;
                    if (pkg?.name) pkgs.push(`${pkg.name}@${pkg.version || ''}`);
                    if (pkg?.publisher?.username?.toLowerCase() === handle.toLowerCase() && pkg?.publisher?.email) {
                        foundEmails.add(pkg.publisher.email);
                    }
                    if (Array.isArray(pkg?.maintainers)) {
                        for (const m of pkg.maintainers) {
                            if (m?.username?.toLowerCase() === handle.toLowerCase() && m?.email) {
                                foundEmails.add(m.email);
                            }
                        }
                    }
                }
                if (pkgs.length > 0) {
                    publicRecords.push(['NPM Published Packages', pkgs.join(', ')]);
                }
            }

            // 10. Chess.com Exact Extraction
            if (chessRes.status === 'fulfilled' && chessRes.value?.username) {
                const ch = chessRes.value;
                foundPlatforms.push(['Chess.com', ch.url || `https://www.chess.com/member/${encodeURIComponent(ch.username)}`]);
                exactIds.push(`Chess.com ID: ${ch.player_id}`);
                if (!primaryAvatar && ch.avatar) primaryAvatar = ch.avatar;
                if (!primaryDisplayName && ch.name) primaryDisplayName = ch.name;
                publicRecords.push(['Chess.com Exact Profile', [
                    `Username: @${ch.username} (Player ID: ${ch.player_id})`,
                    `Name: ${ch.name || '—'} · Status: ${ch.status || 'member'} · Verified: ${ch.verified ? 'Yes' : 'No'}`,
                    ch.followers !== undefined ? `Followers: ${ch.followers}` : null,
                    `Joined: ${new Date(ch.joined * 1000).toUTCString()}`,
                    ch.last_online ? `Last Online: ${new Date(ch.last_online * 1000).toUTCString()}` : null
                ].filter(Boolean).join('\n')]);
            }

            // 11. Lichess Exact Extraction
            if (lichessRes.status === 'fulfilled' && lichessRes.value?.id) {
                const li = lichessRes.value;
                foundPlatforms.push(['Lichess', li.url || `https://lichess.org/@/${encodeURIComponent(li.username)}`]);
                if (li.profile?.bio) {
                    ingestBioAndLinks(li.profile.bio);
                    publicRecords.push(['Lichess Bio', li.profile.bio]);
                }
                if (li.profile?.links) ingestBioAndLinks(li.profile.links);
                publicRecords.push(['Lichess Exact Profile', `Username: ${li.username} · Games: ${li.count?.all ?? 0} · Created: ${new Date(li.createdAt).toUTCString()}`]);
            }

            // 12. Scratch Exact Extraction
            if (scratchRes.status === 'fulfilled' && scratchRes.value?.username) {
                const sc = scratchRes.value;
                foundPlatforms.push(['Scratch', `https://scratch.mit.edu/users/${encodeURIComponent(sc.username)}/`]);
                exactIds.push(`Scratch ID: ${sc.id}`);
                if (sc.profile?.bio) {
                    ingestBioAndLinks(sc.profile.bio);
                    publicRecords.push(['Scratch Exact Bio', sc.profile.bio]);
                }
                if (sc.profile?.status) {
                    ingestBioAndLinks(sc.profile.status);
                    publicRecords.push(['Scratch Status', sc.profile.status]);
                }
                publicRecords.push(['Scratch Exact Meta', `ID: ${sc.id} · Country: ${sc.profile?.country || '—'} · Joined: ${sc.history?.joined ? new Date(sc.history.joined).toUTCString() : '—'}`]);
            }

            // 13. Bluesky Public Actor API
            if (bskyRes.status === 'fulfilled' && bskyRes.value?.did) {
                const bs = bskyRes.value;
                const bsUrl = `https://bsky.app/profile/${encodeURIComponent(bs.handle)}`;
                foundPlatforms.push(['Bluesky', bsUrl]);
                exactIds.push(`Bluesky DID: ${bs.did}`);
                if (!primaryAvatar && bs.avatar) primaryAvatar = bs.avatar;
                if (!primaryDisplayName && bs.displayName) primaryDisplayName = bs.displayName;
                if (bs.description) {
                    ingestBioAndLinks(bs.description);
                    publicRecords.push(['Bluesky Exact Bio', bs.description]);
                }
                publicRecords.push(['Bluesky Exact Profile', [
                    `Handle: @${bs.handle}`,
                    `Exact DID: ${bs.did}`,
                    `Followers: ${bs.followersCount ?? 0} · Following: ${bs.followsCount ?? 0} · Posts: ${bs.postsCount ?? 0}`
                ].join('\n')]);
            }

            // 14. Mastodon Social Public Lookup API
            if (mastodonRes.status === 'fulfilled' && mastodonRes.value?.id) {
                const ms = mastodonRes.value;
                foundPlatforms.push(['Mastodon', ms.url || `https://mastodon.social/@${encodeURIComponent(ms.username)}`]);
                exactIds.push(`Mastodon ID: ${ms.id}`);
                if (!primaryAvatar && ms.avatar) primaryAvatar = ms.avatar;
                if (!primaryDisplayName && ms.display_name) primaryDisplayName = ms.display_name;
                if (ms.note) {
                    const parser = new DOMParser();
                    const cleanNote = parser.parseFromString(ms.note, 'text/html').body.textContent || '';
                    ingestBioAndLinks(cleanNote);
                    publicRecords.push(['Mastodon Bio', cleanNote]);
                }
                publicRecords.push(['Mastodon Exact Profile', `Handle: @${ms.acct} (ID: ${ms.id}) · Followers: ${ms.followers_count} · Created: ${new Date(ms.created_at).toUTCString()}`]);
            }

            // 15. Codeberg public user API (Forgejo-compatible profile endpoint)
            if (codebergRes.status === 'fulfilled' && codebergRes.value?.login) {
                const cb = codebergRes.value;
                const cbUrl = cb.html_url || `https://codeberg.org/${encodeURIComponent(cb.login)}`;
                foundPlatforms.push(['Codeberg', cbUrl]);
                exactIds.push(`Codeberg user ID: ${cb.id}`);
                discoveredAliases.add(cb.login);
                if (!primaryAvatar && cb.avatar_url) primaryAvatar = cb.avatar_url;
                if (!primaryDisplayName && cb.full_name) primaryDisplayName = cb.full_name;
                publicRecords.push(['Codeberg public profile', `Username: ${cb.login} · Public repositories: ${cb.repos ?? 'not supplied'} · Profile: ${cbUrl}`]);
            }

            // 16. Hugging Face public user API
            if (huggingFaceRes.status === 'fulfilled' && huggingFaceRes.value?.name) {
                const hf = huggingFaceRes.value;
                const hfUrl = `https://huggingface.co/${encodeURIComponent(hf.name)}`;
                foundPlatforms.push(['Hugging Face', hfUrl]);
                discoveredAliases.add(hf.name);
                if (!primaryAvatar && hf.avatarUrl) primaryAvatar = hf.avatarUrl;
                if (!primaryDisplayName && hf.fullname) primaryDisplayName = hf.fullname;
                publicRecords.push(['Hugging Face public profile', `Username: ${hf.name} · Type: ${hf.type || 'user'} · Models: ${hf.numModels ?? 'not supplied'} · Datasets: ${hf.numDatasets ?? 'not supplied'} · Profile: ${hfUrl}`]);
            }

            // 17. DEV Community public profile API
            if (devtoRes.status === 'fulfilled' && devtoRes.value?.username) {
                const dev = devtoRes.value;
                const devUrl = `https://dev.to/${encodeURIComponent(dev.username)}`;
                foundPlatforms.push(['DEV Community', devUrl]);
                exactIds.push(`DEV user ID: ${dev.id}`);
                discoveredAliases.add(dev.username);
                if (!primaryAvatar && dev.profile_image) primaryAvatar = dev.profile_image;
                if (!primaryDisplayName && dev.name) primaryDisplayName = dev.name;
                publicRecords.push(['DEV Community public profile', `Username: ${dev.username} · Articles: ${dev.posts_count ?? 'not supplied'} · Profile: ${devUrl}`]);
            }

            // 18. Gravatar Public JSON Profile (if any email was discovered or supplied)
            const emailList = Array.from(foundEmails);
            if (emailList.length > 0) {
                try {
                    const hash = await sha256Hex(emailList[0]);
                    const gravRes = await fetchWithTimeout(`https://en.gravatar.com/${hash}.json`, {}, 5000);
                    if (gravRes.ok) {
                        const gData = await gravRes.json();
                        const entry = gData?.entry?.[0];
                        if (entry) {
                            foundPlatforms.push(['Gravatar', entry.profileUrl || `https://gravatar.com/${hash}`]);
                            if (!primaryAvatar && entry.thumbnailUrl) primaryAvatar = `${entry.thumbnailUrl}?s=256`;
                            if (!primaryDisplayName && entry.displayName) primaryDisplayName = entry.displayName;
                            if (entry.aboutMe) {
                                ingestBioAndLinks(entry.aboutMe);
                                publicRecords.push(['Gravatar Bio', entry.aboutMe]);
                            }
                            if (Array.isArray(entry.accounts) && entry.accounts.length > 0) {
                                const linked = entry.accounts.map(a => `${a.shortname}: ${a.url || a.username}`).join('\n');
                                entry.accounts.forEach(a => { if (a.url) extractedUrls.add(a.url); });
                                publicRecords.push(['Gravatar Verified Accounts', linked]);
                            }
                        }
                    }
                } catch (_) {}
            }

            if (primaryAvatar) {
                avatarImg.src = primaryAvatar;
                avatarImg.style.display = 'block';
                avatarImg.onerror = () => { avatarImg.style.display = 'none'; };
            }
            if (primaryDisplayName) {
                titleEl.textContent = `${primaryDisplayName} (@${handle})`;
            }

            const finalEmails = Array.from(foundEmails);
            const finalUrls = Array.from(extractedUrls);
            const finalCross = Array.from(crossHandles);

            statusPill.textContent = `${foundPlatforms.length} Exact API Match(es) · ${finalEmails.length} Email(s) · ${finalUrls.length} Link(s)`;
            statusPill.className = `sf-badge-pill ${foundPlatforms.length > 0 || finalEmails.length > 0 ? 'ok' : 'source'}`;

            subEl.textContent = foundPlatforms.length > 0
                ? `Found ${foundPlatforms.length} public profile candidate(s) across the available API sources`
                : `Checked ${apiStatusEntries.length} public API sources · unavailable sources are listed above`;

            foundPlatforms.forEach(([platName, platUrl]) => {
                const a = document.createElement('a');
                a.href = platUrl;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.className = 'sf-badge-pill ok';
                a.style.textDecoration = 'none';
                a.textContent = `✓ ${platName} ↗`;
                badgeRow.appendChild(a);
            });

            // 1. Exact Public Emails Card
            const emailCard = renderSnowflakeCard(
                'Exact Extracted Email(s)',
                finalEmails.length > 0
                    ? finalEmails.join('\n')
                    : 'No public email address exposed in profile metadata, bios, commit authors, or package registries.'
            );
            emailCard.style.gridColumn = '1 / -1';
            results.appendChild(emailCard);

            // 2. Exact Platform IDs & Identifiers Card
            if (exactIds.length > 0) {
                const idCard = renderSnowflakeCard('Exact Platform Numeric IDs & DIDs', exactIds.join(' · '));
                idCard.style.gridColumn = '1 / -1';
                results.appendChild(idCard);
            }

            // 3. Cross-Linked Socials & Extracted URLs Card
            if (finalCross.length > 0 || finalUrls.length > 0) {
                const linksText = [
                    finalCross.length > 0 ? `Linked Handles: ${finalCross.join(', ')}` : null,
                    finalUrls.length > 0 ? `Extracted URLs:\n${finalUrls.join('\n')}` : null
                ].filter(Boolean).join('\n\n');
                const linkCard = renderSnowflakeCard('Cross-Linked Handles & Bio URLs', linksText);
                linkCard.style.gridColumn = '1 / -1';
                results.appendChild(linkCard);
            }

            // 4. All Detailed Platform Cards
            publicRecords.forEach(([label, val]) => {
                const card = renderSnowflakeCard(label, val);
                if (val.length > 75 || val.includes('\n')) card.style.gridColumn = '1 / -1';
                results.appendChild(card);
            });

            // 5. One-Click Alias Pivot (if a different linked username was discovered)
            const altAliases = Array.from(discoveredAliases).filter(a => a && a.toLowerCase() !== handle.toLowerCase());
            if (altAliases.length > 0) {
                const pivotCard = document.createElement('div');
                pivotCard.className = 'ddg-result-card';
                pivotCard.style.gridColumn = '1 / -1';
                const pLab = document.createElement('div');
                pLab.className = 'ddg-result-url';
                pLab.style.marginBottom = '8px';
                pLab.textContent = 'Discovered Linked Aliases (Click to Run Deep Scan on Alias)';
                pivotCard.appendChild(pLab);

                const pRow = document.createElement('div');
                pRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;';
                altAliases.forEach(alias => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'quick-pill';
                    btn.textContent = `Pivot → @${alias}`;
                    btn.addEventListener('click', () => runPublicProfileOsint(alias));
                    pRow.appendChild(btn);
                });
                pivotCard.appendChild(pRow);
                results.appendChild(pivotCard);
            }

            // 6. Full 26-Site Public Directory
            const dirCard = document.createElement('div');
            dirCard.className = 'ddg-result-card';
            dirCard.style.gridColumn = '1 / -1';

            const dirLabel = document.createElement('div');
            dirLabel.className = 'ddg-result-url';
            dirLabel.style.marginBottom = '8px';
            dirLabel.textContent = `Public Platform Directory (${PUBLIC_PLATFORM_DIRECTORY.length} Sites · Direct Profile Links)`;
            dirCard.appendChild(dirLabel);

            const dirGrid = document.createElement('div');
            dirGrid.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;';
            const verifiedNames = new Set(foundPlatforms.map(([n]) => n));

            PUBLIC_PLATFORM_DIRECTORY.forEach(([platName, urlBuilder]) => {
                const url = urlBuilder(handle);
                const link = document.createElement('a');
                link.href = url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.className = `sf-badge-pill ${verifiedNames.has(platName) ? 'ok' : ''}`;
                link.style.textDecoration = 'none';
                link.textContent = `${verifiedNames.has(platName) ? '✓ ' : ''}${platName} ↗`;
                dirGrid.appendChild(link);
            });
            dirCard.appendChild(dirGrid);
            results.appendChild(dirCard);

            const reportLines = [
                `Target Handle: @${handle}`,
                `Display Name: ${primaryDisplayName || handle}`,
                `Exact IDs: ${exactIds.join(', ') || 'None'}`,
                `Exact Public Email(s): ${finalEmails.join(', ') || 'None disclosed'}`,
                `Cross-Linked Handles: ${finalCross.join(', ') || 'None'}`,
                `Extracted URLs: ${finalUrls.join(', ') || 'None'}`,
                `Verified Platforms (${foundPlatforms.length}): ${foundPlatforms.map(([p, u]) => `${p} (${u})`).join(', ') || 'None'}`,
                ...publicRecords.map(([k, v]) => `\n[${k}]\n${v}`)
            ];
            lastOsintReportText = reportLines.join('\n');
            if (copyAllOsintBtn) copyAllOsintBtn.disabled = false;
        }

        const osintRunBtn = document.getElementById('osintRunBtn');
        const osintHandleInput = document.getElementById('osintHandleInput');
        if (osintRunBtn) {
            osintRunBtn.addEventListener('click', (e) => {
                e.preventDefault();
                runPublicProfileOsint();
            });
        }
        if (osintHandleInput) {
            osintHandleInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    runPublicProfileOsint();
                }
            });
        }

        // ── Shared API client (separate module) ───────────────────────────
        const publicApiClient = createApiClient({ maxConcurrency: 8, cacheTtlMs: 2 * 60 * 1000, maxRetries: 2, maxRetryDelayMs: 4000, onDiagnostics: () => updateApiHealthStatus() });
        const publicApiDiagnostics = publicApiClient.diagnostics;
        function updateApiHealthStatus() {
            const el = document.getElementById('apiHealthStatus');
            if (!el) return;
            el.textContent = `Public APIs: ${publicApiDiagnostics.ok} responded · ${publicApiDiagnostics.cached} cached · ${publicApiDiagnostics.deduplicated || 0} shared · ${publicApiDiagnostics.retried} retries · ${publicApiDiagnostics.limited} rate-limited · ${publicApiDiagnostics.timedOut} timed out · ${publicApiDiagnostics.active || 0}/8 active`;
        }
        async function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
            if (timeoutMs == null) timeoutMs = 8000;
            if (typeof voidLookup !== 'undefined' && voidLookup.timeoutMs && [6500, 7000, 8000].includes(timeoutMs)) timeoutMs = voidLookup.timeoutMs;
            return publicApiClient.fetch(url, options, timeoutMs);
        }

        // ── Lookup power settings (persisted) ─────────────────────────────
        const VOID_LOOKUP_KEY = 'k1ng-spikey-void-lookup-settings-v1';
        const VOID_LOOKUP_DEFAULTS = {
            timeoutMs: 8000,
            ctLimit: 40,
            chainLimit: 15,
            cveLimit: 8,
            useIpwho: true,
            useIpapi: true,
            useIpApiCom: true,
            useGeojs: true,
            useIpinfo: true,
            usePtr: true,
            autoCaseLog: true,
            prefillTarget: true,
            aggressiveDns: false,
            safeHints: true,
            defaultTarget: ''
        };
        let voidLookup = { ...VOID_LOOKUP_DEFAULTS };
        try {
            const raw = JSON.parse(localStorage.getItem(VOID_LOOKUP_KEY) || 'null');
            if (raw && typeof raw === 'object') voidLookup = { ...VOID_LOOKUP_DEFAULTS, ...raw };
        } catch (_) {}

        function voidLookupClamp() {
            voidLookup.timeoutMs = Math.min(20000, Math.max(3000, Number(voidLookup.timeoutMs) || 8000));
            voidLookup.ctLimit = Math.min(120, Math.max(10, Number(voidLookup.ctLimit) || 40));
            voidLookup.chainLimit = Math.min(40, Math.max(5, Number(voidLookup.chainLimit) || 15));
            voidLookup.cveLimit = Math.min(20, Math.max(3, Number(voidLookup.cveLimit) || 8));
            voidLookup.defaultTarget = String(voidLookup.defaultTarget || '').trim().slice(0, 120);
        }
        voidLookupClamp();

        function saveVoidLookupSettings() {
            voidLookupClamp();
            try { localStorage.setItem(VOID_LOOKUP_KEY, JSON.stringify(voidLookup)); } catch (_) {}
            const st = document.getElementById('setLookupStatus');
            if (st) st.textContent = 'Lookup settings saved · timeout ' + voidLookup.timeoutMs + 'ms · CT ' + voidLookup.ctLimit + ' · chain ' + voidLookup.chainLimit;
        }
        function syncLookupSettingsUi() {
            const map = [
                ['setLookupTimeout', 'timeoutMs', 'setLookupTimeoutOut'],
                ['setCtLimit', 'ctLimit', 'setCtLimitOut'],
                ['setChainLimit', 'chainLimit', 'setChainLimitOut'],
                ['setCveLimit', 'cveLimit', 'setCveLimitOut']
            ];
            map.forEach(([id, key, outId]) => {
                const el = document.getElementById(id);
                const out = document.getElementById(outId);
                if (el) el.value = voidLookup[key];
                if (out) out.textContent = String(voidLookup[key]);
            });
            const checks = [
                ['setUseIpwho', 'useIpwho'],
                ['setUseIpapi', 'useIpapi'],
                ['setUseIpApiCom', 'useIpApiCom'],
                ['setUseGeojs', 'useGeojs'],
                ['setUseIpinfo', 'useIpinfo'],
                ['setUsePtr', 'usePtr'],
                ['setAutoCaseLog', 'autoCaseLog'],
                ['setPrefillTarget', 'prefillTarget'],
                ['setAggressiveDns', 'aggressiveDns'],
                ['setSafeHints', 'safeHints']
            ];
            checks.forEach(([id, key]) => {
                const el = document.getElementById(id);
                if (el) el.checked = !!voidLookup[key];
            });
            const dt = document.getElementById('setDefaultTarget');
            if (dt) dt.value = voidLookup.defaultTarget || '';
        }
        function readLookupSettingsFromUi() {
            const num = (id, fallback) => {
                const el = document.getElementById(id);
                return el ? Number(el.value) : fallback;
            };
            voidLookup.timeoutMs = num('setLookupTimeout', voidLookup.timeoutMs);
            voidLookup.ctLimit = num('setCtLimit', voidLookup.ctLimit);
            voidLookup.chainLimit = num('setChainLimit', voidLookup.chainLimit);
            voidLookup.cveLimit = num('setCveLimit', voidLookup.cveLimit);
            voidLookup.useIpwho = !!document.getElementById('setUseIpwho')?.checked;
            voidLookup.useIpapi = !!document.getElementById('setUseIpapi')?.checked;
            voidLookup.useIpApiCom = !!document.getElementById('setUseIpApiCom')?.checked;
            voidLookup.useGeojs = !!document.getElementById('setUseGeojs')?.checked;
            voidLookup.useIpinfo = !!document.getElementById('setUseIpinfo')?.checked;
            voidLookup.usePtr = !!document.getElementById('setUsePtr')?.checked;
            voidLookup.autoCaseLog = !!document.getElementById('setAutoCaseLog')?.checked;
            voidLookup.prefillTarget = !!document.getElementById('setPrefillTarget')?.checked;
            voidLookup.aggressiveDns = !!document.getElementById('setAggressiveDns')?.checked;
            voidLookup.safeHints = !!document.getElementById('setSafeHints')?.checked;
            voidLookup.defaultTarget = document.getElementById('setDefaultTarget')?.value || '';
            voidLookupClamp();
        }
        function bindLookupSettingsUi() {
            syncLookupSettingsUi();
            ['setLookupTimeout','setCtLimit','setChainLimit','setCveLimit'].forEach(id => {
                const el = document.getElementById(id);
                const out = document.getElementById(id + 'Out');
                el?.addEventListener('input', () => {
                    if (out) out.textContent = el.value;
                });
            });
            document.getElementById('setSaveLookupBtn')?.addEventListener('click', () => {
                readLookupSettingsFromUi();
                saveVoidLookupSettings();
                if (voidLookup.defaultTarget && typeof csintSetTarget === 'function') {
                    try { csintSetTarget(voidLookup.defaultTarget); } catch (_) {}
                }
            });
            document.getElementById('setResetLookupBtn')?.addEventListener('click', () => {
                voidLookup = { ...VOID_LOOKUP_DEFAULTS };
                saveVoidLookupSettings();
                syncLookupSettingsUi();
            });
            document.getElementById('setExportCaseBtn')?.addEventListener('click', () => {
                try {
                    const payload = localStorage.getItem('k1ng-spikey-void-csint-case-v1') || '{"events":[]}';
                    const blob = new Blob([payload], { type: 'application/json' });
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(blob);
                    a.download = 'void-csint-case.json';
                    a.click();
                    URL.revokeObjectURL(a.href);
                    const st = document.getElementById('setLookupStatus');
                    if (st) st.textContent = 'Case file export started.';
                } catch (err) {
                    const st = document.getElementById('setLookupStatus');
                    if (st) st.textContent = 'Export failed: ' + (err?.message || err);
                }
            });
            document.getElementById('setClearCaseBtn')?.addEventListener('click', () => {
                try {
                    localStorage.removeItem('k1ng-spikey-void-csint-case-v1');
                    if (typeof csintCase !== 'undefined') {
                        csintCase = { target: '', events: [], updatedAt: 0 };
                    }
                    const st = document.getElementById('setLookupStatus');
                    if (st) st.textContent = 'Case file cleared.';
                } catch (_) {}
            });
        }
        // bind when DOM ready (script is at end of body so OK)
        try { bindLookupSettingsUi(); } catch (_) {}


        function fallbackCopy(text) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch (_) {}
            document.body.removeChild(ta);
        }

        function copyTextSafe(text, btnEl, defaultLabel) {
            if (!text) return;
            const done = () => {
                if (!btnEl) return;
                btnEl.textContent = 'Copied!';
                setTimeout(() => { btnEl.textContent = defaultLabel; }, 1500);
            };
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(text).then(done).catch(() => {
                    fallbackCopy(text);
                    done();
                });
            } else {
                fallbackCopy(text);
                done();
            }
        }

        // ── Discord Snowflake Decoder & Profile API ──────────────────────
        const DISCORD_EPOCH_MS = 1420070400000;
        const copyAllSnowflakeBtn = document.getElementById('copyAllSnowflakeBtn');
        const toggleSfApiBtn = document.getElementById('toggleSfApiBtn');
        const sfApiDrawer = document.getElementById('sfApiDrawer');
        const sfBotTokenInput = document.getElementById('sfBotTokenInput');
        const sfSaveTokenBtn = document.getElementById('sfSaveTokenBtn');
        const sfClearTokenBtn = document.getElementById('sfClearTokenBtn');
        const sfTokenStatus = document.getElementById('sfTokenStatus');
        let lastDecodedSummaryText = '';

        function getSavedBotToken() {
            try { return localStorage.getItem('void-discord-bot-token') || ''; } catch (_) { return ''; }
        }
        function refreshSfTokenStatus() {
            const tok = getSavedBotToken();
            if (sfTokenStatus) {
                sfTokenStatus.textContent = tok ? 'Custom Discord Bot Token active' : 'Using zero-config public lookup APIs';
            }
            if (sfBotTokenInput && tok) sfBotTokenInput.value = tok;
        }
        refreshSfTokenStatus();

        if (toggleSfApiBtn && sfApiDrawer) {
            toggleSfApiBtn.addEventListener('click', () => sfApiDrawer.classList.toggle('open'));
        }
        if (sfSaveTokenBtn && sfBotTokenInput) {
            sfSaveTokenBtn.addEventListener('click', () => {
                const val = sfBotTokenInput.value.trim().replace(/^Bot\s+/i, '');
                try { localStorage.setItem('void-discord-bot-token', val); } catch (_) {}
                refreshSfTokenStatus();
            });
        }
        if (sfClearTokenBtn && sfBotTokenInput) {
            sfClearTokenBtn.addEventListener('click', () => {
                sfBotTokenInput.value = '';
                try { localStorage.removeItem('void-discord-bot-token'); } catch (_) {}
                refreshSfTokenStatus();
            });
        }
        if (copyAllSnowflakeBtn) {
            copyAllSnowflakeBtn.addEventListener('click', () => copyTextSafe(lastDecodedSummaryText, copyAllSnowflakeBtn, 'Copy All'));
        }

        function decodeDiscordSnowflake(raw) {
            const idStr = String(raw || '').replace(/\D/g, '');
            if (idStr.length < 17 || idStr.length > 20) {
                throw new Error('Need a Discord ID with 17–20 digits (paste raw ID or <@id>).');
            }
            const id = BigInt(idStr);
            const timestamp = Number((id >> 22n) + BigInt(DISCORD_EPOCH_MS));
            const worker = Number((id >> 17n) & 0x1Fn);
            const process = Number((id >> 12n) & 0x1Fn);
            const increment = Number(id & 0xFFFn);
            const created = new Date(timestamp);
            if (Number.isNaN(created.getTime())) {
                throw new Error('Invalid timestamp from this ID.');
            }
            let local;
            try { local = created.toLocaleString(); } catch (_) { local = created.toString(); }
            return {
                id: idStr,
                timestamp,
                iso: created.toISOString(),
                local,
                ageMs: Date.now() - timestamp,
                worker,
                process,
                increment,
                hexFull: '0x' + id.toString(16).toUpperCase(),
                binary: id.toString(2).padStart(64, '0')
            };
        }

        function formatAge(ms) {
            if (ms < 0) return 'in the future';
            const s = Math.floor(ms / 1000);
            const mins = Math.floor(s / 60);
            const hrs = Math.floor(mins / 60);
            const days = Math.floor(hrs / 24);
            const years = Math.floor(days / 365.25);
            if (years > 0) return years + 'y ' + (days % 365) + 'd old';
            if (days > 0) return days + 'd ' + (hrs % 24) + 'h old';
            if (hrs > 0) return hrs + 'h ' + (mins % 60) + 'm old';
            if (mins > 0) return mins + 'm ' + (s % 60) + 's old';
            return s + 's old';
        }

        function renderSnowflakeCard(label, value) {
            const el = document.createElement('div');
            el.className = 'ddg-result-card';
            const lab = document.createElement('div');
            lab.className = 'ddg-result-url';
            lab.style.marginBottom = '4px';
            lab.textContent = label;
            const val = document.createElement('p');
            val.className = 'ddg-result-snippet';
            val.style.margin = '0';
            val.style.wordBreak = 'break-all';
            val.style.fontFamily = 'ui-monospace, monospace';
            val.style.fontSize = '12.5px';
            val.style.whiteSpace = 'pre-wrap';
            val.textContent = value;
            el.appendChild(lab);
            el.appendChild(val);
            return el;
        }

        function decorativeNetFlare(idStr) {
            let h = 2166136261;
            for (let i = 0; i < idStr.length; i++) {
                h ^= idStr.charCodeAt(i);
                h = Math.imul(h, 16777619);
            }
            h = h >>> 0;
            const ipv4 = `${(h >>> 24) & 255}.${(h >>> 16) & 255}.${(h >>> 8) & 255}.${h & 255}`;
            const segs = [];
            let x = h;
            for (let i = 0; i < 8; i++) {
                segs.push((x & 0xffff).toString(16).padStart(4, '0'));
                x = Math.imul(x, 48271) >>> 0;
            }
            return { ipv4, ipv6: segs.join(':') };
        }

        function defaultAvatarIndex(idStr) {
            try { return Number((BigInt(idStr) >> 22n) % 6n); } catch (_) { return 0; }
        }

        const DISCORD_FLAG_NAMES = [
            [1 << 0, 'Discord Staff'],
            [1 << 1, 'Partnered Server Owner'],
            [1 << 2, 'HypeSquad Events'],
            [1 << 3, 'Bug Hunter Lv1'],
            [1 << 6, 'HypeSquad Bravery'],
            [1 << 7, 'HypeSquad Brilliance'],
            [1 << 8, 'HypeSquad Balance'],
            [1 << 9, 'Early Supporter'],
            [1 << 14, 'Bug Hunter Lv2'],
            [1 << 16, 'Verified Bot'],
            [1 << 17, 'Early Verified Bot Dev'],
            [1 << 18, 'Moderator Programs Alumni'],
            [1 << 22, 'Active Developer']
        ];

        function parseDiscordBadges(flags = 0) {
            const list = [];
            for (const [bit, name] of DISCORD_FLAG_NAMES) {
                if ((flags & bit) === bit) list.push(name);
            }
            return list;
        }

        function buildDiscordCdnAvatar(idStr, hash) {
            if (!hash) return `https://cdn.discordapp.com/embed/avatars/${defaultAvatarIndex(idStr)}.png`;
            if (hash.startsWith('http')) return hash;
            const ext = hash.startsWith('a_') ? 'gif' : 'png';
            return `https://cdn.discordapp.com/avatars/${idStr}/${hash}.${ext}?size=256`;
        }

        function buildDiscordCdnBanner(idStr, hash) {
            if (!hash) return '';
            if (hash.startsWith('http')) return hash;
            const ext = hash.startsWith('a_') ? 'gif' : 'png';
            return `https://cdn.discordapp.com/banners/${idStr}/${hash}.${ext}?size=600`;
        }

        async function fetchDiscordProfileMultiSource(idStr) {
            const botToken = getSavedBotToken();
            if (botToken) {
                try {
                    const res = await fetchWithTimeout(`https://discord.com/api/v10/users/${idStr}`, {
                        headers: { Authorization: `Bot ${botToken}` }
                    }, 5500);
                    if (res.ok) {
                        const u = await res.json();
                        return {
                            source: 'Discord API v10 (Bot)',
                            username: u.username || '',
                            globalName: u.global_name || '',
                            discriminator: u.discriminator && u.discriminator !== '0' ? u.discriminator : null,
                            avatarUrl: buildDiscordCdnAvatar(idStr, u.avatar),
                            bannerUrl: buildDiscordCdnBanner(idStr, u.banner),
                            accentColor: u.accent_color ? `#${u.accent_color.toString(16).padStart(6, '0')}` : null,
                            badges: parseDiscordBadges(u.public_flags || u.flags || 0),
                            bot: Boolean(u.bot)
                        };
                    }
                } catch (_) {}
            }

            const [mesalytic, japi, lanyard] = await Promise.allSettled([
                fetchWithTimeout(`https://lookup.mesalytic.moe/api/v1/users/${idStr}`, {}, 5500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://japi.rest/discord/v1/user/${idStr}`, {}, 5500).then(r => r.ok ? r.json() : null),
                fetchWithTimeout(`https://api.lanyard.rest/v1/users/${idStr}`, {}, 5500).then(r => r.ok ? r.json() : null)
            ]);

            if (mesalytic.status === 'fulfilled' && mesalytic.value?.id) {
                const u = mesalytic.value;
                return {
                    source: 'Mesalytic Lookup API',
                    username: u.username || '',
                    globalName: u.global_name || u.display_name || '',
                    discriminator: u.discriminator && u.discriminator !== '0' ? u.discriminator : null,
                    avatarUrl: u.avatar?.link || buildDiscordCdnAvatar(idStr, u.avatar?.id || u.avatar),
                    bannerUrl: u.banner?.link || buildDiscordCdnBanner(idStr, u.banner?.id || u.banner),
                    accentColor: u.accent_color || null,
                    badges: Array.isArray(u.badges) ? u.badges : parseDiscordBadges(u.public_flags || 0),
                    bot: Boolean(u.bot)
                };
            }

            if (japi.status === 'fulfilled' && japi.value?.data?.id) {
                const u = japi.value.data;
                return {
                    source: 'JAPI Discord Lookup',
                    username: u.username || '',
                    globalName: u.global_name || u.display_name || '',
                    discriminator: u.discriminator && u.discriminator !== '0' ? u.discriminator : null,
                    avatarUrl: u.avatarURL || buildDiscordCdnAvatar(idStr, u.avatar),
                    bannerUrl: u.bannerURL || buildDiscordCdnBanner(idStr, u.banner),
                    accentColor: u.accent_color ? `#${Number(u.accent_color).toString(16).padStart(6, '0')}` : null,
                    badges: Array.isArray(u.public_flags_array) ? u.public_flags_array : parseDiscordBadges(u.public_flags || 0),
                    bot: Boolean(u.bot)
                };
            }

            if (lanyard.status === 'fulfilled' && lanyard.value?.success && lanyard.value?.data?.discord_user) {
                const u = lanyard.value.data.discord_user;
                return {
                    source: `Lanyard (${lanyard.value.data.discord_status || 'online'})`,
                    username: u.username || '',
                    globalName: u.global_name || u.display_name || '',
                    discriminator: u.discriminator && u.discriminator !== '0' ? u.discriminator : null,
                    avatarUrl: buildDiscordCdnAvatar(idStr, u.avatar),
                    bannerUrl: '',
                    accentColor: null,
                    badges: parseDiscordBadges(u.public_flags || 0),
                    bot: Boolean(u.bot)
                };
            }

            return null;
        }

        function buildSnowflakeSummaryText(d, net, tokenPrefix, profile) {
            const lines = [
                `Snowflake ID: ${d.id}`,
                `Token Prefix (Base64): ${tokenPrefix}`,
                profile ? `Display Name: ${profile.globalName || profile.username}` : 'Display Name: (not resolved)',
                profile ? `Username: ${profile.discriminator ? `${profile.username}#${profile.discriminator}` : `@${profile.username}`}` : '',
                profile ? `Avatar URL: ${profile.avatarUrl}` : '',
                profile?.bannerUrl ? `Banner URL: ${profile.bannerUrl}` : '',
                profile?.badges?.length ? `Badges: ${profile.badges.join(', ')}` : '',
                `Created (Local): ${d.local}`,
                `Created (UTC ISO): ${d.iso}`,
                `Unix Timestamp (ms): ${d.timestamp}`,
                `Age: ${formatAge(d.ageMs)}`,
                `Hex: ${d.hexFull}`,
                `Worker ID: ${d.worker}`,
                `Process ID: ${d.process}`,
                `Increment: ${d.increment}`,
                `Binary (64-bit): ${d.binary}`,
                `IPv4 (UI): ${net.ipv4}`,
                `IPv6 (UI): ${net.ipv6}`
            ].filter(Boolean);
            return lines.join('\n');
        }

        async function runSnowflakeDecode() {
            const input = document.getElementById('snowflakeInput');
            const results = document.getElementById('snowflakeResults');
            if (!input || !results) return;
            results.innerHTML = '';
            lastDecodedSummaryText = '';
            if (copyAllSnowflakeBtn) copyAllSnowflakeBtn.disabled = true;

            try {
                const d = decodeDiscordSnowflake(input.value);
                const defIdx = defaultAvatarIndex(d.id);
                const defaultPfp = `https://cdn.discordapp.com/embed/avatars/${defIdx}.png`;
                const net = decorativeNetFlare(d.id);
                const tokenPrefix = btoa(d.id);

                const head = document.createElement('div');
                head.className = 'ddg-result-card';
                head.style.gridColumn = '1 / -1';

                const bannerImg = document.createElement('img');
                bannerImg.className = 'sf-profile-banner';
                bannerImg.alt = 'Profile banner';
                bannerImg.style.display = 'none';
                head.appendChild(bannerImg);

                const row = document.createElement('div');
                row.style.cssText = 'display:flex;gap:14px;align-items:center;flex-wrap:wrap;';

                const img = document.createElement('img');
                img.src = defaultPfp;
                img.alt = 'avatar';
                img.width = 76;
                img.height = 76;
                img.style.cssText = 'border-radius:50%;border:2px solid var(--glass-border);background:rgba(0,0,0,0.25);object-fit:cover;flex-shrink:0;';

                const meta = document.createElement('div');
                meta.style.cssText = 'flex:1;min-width:200px;';

                const displayEl = document.createElement('div');
                displayEl.style.cssText = 'font-size:18px;font-weight:700;color:#faf5ff;';
                displayEl.textContent = 'Querying Discord Profile APIs…';

                const handleEl = document.createElement('div');
                handleEl.className = 'ddg-result-url';
                handleEl.style.margin = '4px 0 8px 0';
                handleEl.textContent = `ID: ${d.id}`;

                const badgesWrap = document.createElement('div');
                badgesWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;';

                const sourcePill = document.createElement('span');
                sourcePill.className = 'sf-badge-pill source';
                sourcePill.textContent = 'Fetching…';
                badgesWrap.appendChild(sourcePill);

                meta.appendChild(displayEl);
                meta.appendChild(handleEl);
                meta.appendChild(badgesWrap);
                row.appendChild(img);
                row.appendChild(meta);
                head.appendChild(row);
                results.appendChild(head);

                results.appendChild(renderSnowflakeCard('Snowflake ID', d.id));
                results.appendChild(renderSnowflakeCard('Token Prefix (Base64)', tokenPrefix));
                results.appendChild(renderSnowflakeCard('Created (local)', d.local));
                results.appendChild(renderSnowflakeCard('Created (UTC ISO)', d.iso));
                results.appendChild(renderSnowflakeCard('Unix timestamp (ms)', String(d.timestamp)));
                results.appendChild(renderSnowflakeCard('Age', formatAge(d.ageMs)));
                results.appendChild(renderSnowflakeCard('Hex', d.hexFull));
                results.appendChild(renderSnowflakeCard('Worker ID', String(d.worker)));
                results.appendChild(renderSnowflakeCard('Process ID', String(d.process)));
                results.appendChild(renderSnowflakeCard('Increment', String(d.increment)));
                results.appendChild(renderSnowflakeCard('Binary (64-bit)', d.binary));
                results.appendChild(renderSnowflakeCard('IPv4 (UI)', net.ipv4));
                results.appendChild(renderSnowflakeCard('IPv6 (UI)', net.ipv6));

                lastDecodedSummaryText = buildSnowflakeSummaryText(d, net, tokenPrefix, null);
                if (copyAllSnowflakeBtn) copyAllSnowflakeBtn.disabled = false;

                const profile = await fetchDiscordProfileMultiSource(d.id);
                if (profile) {
                    img.src = profile.avatarUrl;
                    img.onerror = () => { img.src = defaultPfp; };
                    if (profile.bannerUrl) {
                        bannerImg.src = profile.bannerUrl;
                        bannerImg.style.display = 'block';
                        bannerImg.onerror = () => { bannerImg.style.display = 'none'; };
                    }
                    const tag = profile.discriminator ? `${profile.username}#${profile.discriminator}` : `@${profile.username}`;
                    displayEl.textContent = profile.globalName || profile.username || d.id;
                    handleEl.textContent = `${tag} · ID: ${d.id}`;
                    sourcePill.textContent = profile.source;
                    if (profile.bot) {
                        const botPill = document.createElement('span');
                        botPill.className = 'sf-badge-pill';
                        botPill.textContent = 'BOT';
                        badgesWrap.appendChild(botPill);
                    }
                    profile.badges.forEach(b => {
                        const bp = document.createElement('span');
                        bp.className = 'sf-badge-pill';
                        bp.textContent = b;
                        badgesWrap.appendChild(bp);
                    });
                    lastDecodedSummaryText = buildSnowflakeSummaryText(d, net, tokenPrefix, profile);
                } else {
                    displayEl.textContent = `User ${d.id}`;
                    handleEl.textContent = `Default Avatar #${defIdx} · ID: ${d.id}`;
                    sourcePill.textContent = 'No public profile cached (add Bot Token for direct lookup)';
                }
            } catch (err) {
                results.appendChild(renderSnowflakeCard('Error', err && err.message ? err.message : String(err)));
            }
        }

        const snowflakeDecodeBtn = document.getElementById('snowflakeDecodeBtn');
        const snowflakeInputEl = document.getElementById('snowflakeInput');
        if (snowflakeDecodeBtn) {
            snowflakeDecodeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                runSnowflakeDecode();
            });
        }
        if (snowflakeInputEl) {
            snowflakeInputEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    runSnowflakeDecode();
                }
            });
        }

        // ── Email Verifier (Syntax, Typo, Disposable & DNS MX/SPF/DMARC) ─
        const copyAllEmailBtn = document.getElementById('copyAllEmailBtn');
        let lastEmailReportText = '';
        if (copyAllEmailBtn) {
            copyAllEmailBtn.addEventListener('click', () => copyTextSafe(lastEmailReportText, copyAllEmailBtn, 'Copy Report'));
        }

        const DOMAIN_TYPOS = {
            'gamil.com': 'gmail.com', 'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.co': 'gmail.com',
            'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yhoo.com': 'yahoo.com',
            'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'outlok.com': 'outlook.com', 'outllok.com': 'outlook.com',
            'iclod.com': 'icloud.com', 'icoud.com': 'icloud.com', 'protomail.com': 'protonmail.com'
        };
        const DISPOSABLE_DOMAINS = new Set([
            'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'throwawaymail.com',
            'yopmail.com', 'trashmail.com', 'getnada.com', 'sharklasers.com', 'dispostable.com', 'maildrop.cc'
        ]);
        const ROLE_PREFIXES = new Set([
            'admin', 'administrator', 'support', 'info', 'contact', 'sales', 'billing', 'noreply', 'no-reply', 'postmaster', 'abuse', 'security', 'help'
        ]);

        async function queryCloudflareDns(name, type) {
            const encodedName = encodeURIComponent(String(name || '').trim().replace(/\.$/, ''));
            const encodedType = encodeURIComponent(String(type || 'A').toUpperCase());
            const resolvers = [
                { name: 'Cloudflare DNS', url: `https://cloudflare-dns.com/dns-query?name=${encodedName}&type=${encodedType}` },
                { name: 'Google DNS', url: `https://dns.google/resolve?name=${encodedName}&type=${encodedType}` }
            ];
            const failures = [];
            for (const resolver of resolvers) {
                try {
                    const response = await fetchWithTimeout(resolver.url, { headers: { Accept: 'application/dns-json' } }, 6500);
                    if (!response.ok) throw new Error(`${resolver.name} HTTP ${response.status}`);
                    const data = await response.json();
                    if (!data || !Number.isFinite(Number(data.Status))) throw new Error(`${resolver.name} returned an invalid DNS response`);
                    data._resolver = resolver.name;
                    return data;
                } catch (error) {
                    failures.push(`${resolver.name}: ${error?.message || error}`);
                }
            }
            throw new Error(`All public DNS resolvers failed. ${failures.join(' · ')}`);
        }

        async function runEmailVerification() {
            const input = document.getElementById('emailVerifyInput');
            const results = document.getElementById('emailVerifyResults');
            if (!input || !results) return;
            const raw = input.value.trim();
            results.innerHTML = '';
            lastEmailReportText = '';
            if (copyAllEmailBtn) copyAllEmailBtn.disabled = true;

            const syntaxOk = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(raw);
            if (!syntaxOk) {
                results.appendChild(renderSnowflakeCard('Syntax Invalid', 'Enter a valid email address in the form user@domain.tld.'));
                return;
            }

            const atIdx = raw.lastIndexOf('@');
            const localPart = raw.slice(0, atIdx);
            const domain = raw.slice(atIdx + 1).toLowerCase();
            const suggestedDomain = DOMAIN_TYPOS[domain] || null;
            const isDisposable = DISPOSABLE_DOMAINS.has(domain);
            const baseUser = localPart.split('+')[0].toLowerCase();
            const isRole = ROLE_PREFIXES.has(baseUser);
            const hasSubAddress = localPart.includes('+');

            const banner = document.createElement('div');
            banner.className = 'ddg-result-card';
            banner.style.gridColumn = '1 / -1';
            const title = document.createElement('div');
            title.style.cssText = 'font-size:17px;font-weight:700;color:#faf5ff;margin-bottom:6px;';
            title.textContent = raw;
            const statusText = document.createElement('p');
            statusText.className = 'ddg-result-snippet';
            statusText.textContent = 'Querying public DNS for A/AAAA, MX, NS, CAA, TXT, SPF, DMARC, and common DKIM selectors…';
            banner.appendChild(title);
            banner.appendChild(statusText);
            results.appendChild(banner);

            let mxRecords = [];
            let nsRecords = [];
            let aaaaRecords = [];
            let caaRecords = [];
            let aRecords = [];
            let txtRecords = [];
            let dkimRecords = [];
            let spfRecord = 'None found';
            let dmarcRecord = 'None found';
            let dnsStatus = 'Unreachable';

            try {
                const dkimSelectors = ['default', 'google', 'selector1', 'selector2', 's1', 's2'];
                const [mxRes, txtRes, dmarcRes, nsRes, aaaaRes, caaRes, aRes, ...dkimResults] = await Promise.allSettled([
                    queryCloudflareDns(domain, 'MX'),
                    queryCloudflareDns(domain, 'TXT'),
                    queryCloudflareDns(`_dmarc.${domain}`, 'TXT'),
                    queryCloudflareDns(domain, 'NS'),
                    queryCloudflareDns(domain, 'AAAA'),
                    queryCloudflareDns(domain, 'CAA'),
                    queryCloudflareDns(domain, 'A'),
                    ...dkimSelectors.map(selector => queryCloudflareDns(`${selector}._domainkey.${domain}`, 'TXT'))
                ]);

                const recordsOf = (settled, type) => settled?.status === 'fulfilled'
                    ? (settled.value.Answer || []).filter(a => a.type === type).map(a => String(a.data || '').replace(/^"|"$/g, ''))
                    : [];
                nsRecords = recordsOf(nsRes, 2);
                aaaaRecords = recordsOf(aaaaRes, 28);
                caaRecords = recordsOf(caaRes, 257);
                aRecords = recordsOf(aRes, 1);
                txtRecords = recordsOf(txtRes, 16);
                dkimRecords = dkimResults.flatMap((result, idx) => recordsOf(result, 16).map(value => `${dkimSelectors[idx]}: ${value}`));
                if (mxRes.status === 'fulfilled') {
                    dnsStatus = mxRes.value.Status === 0 ? 'NOERROR (Domain responds)' : `DNS Status ${mxRes.value.Status}`;
                    mxRecords = (mxRes.value.Answer || [])
                        .filter(a => a.type === 15)
                        .map(a => a.data)
                        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
                }
                if (txtRes.status === 'fulfilled') {
                    const spf = (txtRes.value.Answer || []).find(a => /v=spf1/i.test(a.data || ''));
                    if (spf) spfRecord = spf.data.replace(/^"|"$/g, '');
                }
                if (dmarcRes.status === 'fulfilled') {
                    const dm = (dmarcRes.value.Answer || []).find(a => /v=DMARC1/i.test(a.data || ''));
                    if (dm) dmarcRecord = dm.data.replace(/^"|"$/g, '');
                }
            } catch (e) {
                dnsStatus = `Error: ${e.message}`;
            }

            const deliverable = mxRecords.length > 0 && !isDisposable;
            statusText.textContent = deliverable
                ? `Valid format & active mail servers (${mxRecords.length} MX record${mxRecords.length > 1 ? 's' : ''})`
                : (mxRecords.length === 0 ? 'No MX mail servers found for this domain' : 'Disposable email domain detected');

            results.appendChild(renderSnowflakeCard('RFC Syntax', 'Valid ✓'));
            results.appendChild(renderSnowflakeCard('Domain', domain));
            results.appendChild(renderSnowflakeCard('Typo Suggestion', suggestedDomain ? `Did you mean ${localPart}@${suggestedDomain}?` : 'None'));
            results.appendChild(renderSnowflakeCard('Disposable Provider', isDisposable ? 'Yes (High Risk)' : 'No'));
            results.appendChild(renderSnowflakeCard('Role / Sub-address', `${isRole ? 'Role Inbox' : 'Personal'}${hasSubAddress ? ' · +Alias' : ''}`));
            results.appendChild(renderSnowflakeCard('DNS Status', dnsStatus));
            const mxCard = renderSnowflakeCard('MX Mail Servers', mxRecords.length ? mxRecords.join('\n') : 'No MX records');
            mxCard.style.gridColumn = '1 / -1';
            results.appendChild(mxCard);
            const txtCard = renderSnowflakeCard('TXT Records', txtRecords.length ? txtRecords.join('\n') : 'No TXT records returned / query blocked');
            txtCard.style.gridColumn = '1 / -1'; results.appendChild(txtCard);
            const spfCard = renderSnowflakeCard('SPF Policy', spfRecord);
            spfCard.style.gridColumn = '1 / -1';
            results.appendChild(spfCard);
            const dmarcCard = renderSnowflakeCard('DMARC Policy', dmarcRecord);
            dmarcCard.style.gridColumn = '1 / -1';
            results.appendChild(dmarcCard);
            const nsCard = renderSnowflakeCard('NS Records', nsRecords.length ? nsRecords.join('\n') : 'No NS records returned / query blocked');
            nsCard.style.gridColumn = '1 / -1'; results.appendChild(nsCard);
            const aaaaCard = renderSnowflakeCard('AAAA Records', aaaaRecords.length ? aaaaRecords.join('\n') : 'No AAAA records');
            aaaaCard.style.gridColumn = '1 / -1'; results.appendChild(aaaaCard);
            const caaCard = renderSnowflakeCard('CAA Records', caaRecords.length ? caaRecords.join('\n') : 'No CAA records');
            caaCard.style.gridColumn = '1 / -1'; results.appendChild(caaCard);
            const aCard = renderSnowflakeCard('A Records', aRecords.length ? aRecords.join('\n') : 'No A records');
            aCard.style.gridColumn = '1 / -1'; results.appendChild(aCard);
            const dkimCard = renderSnowflakeCard('Common DKIM Selectors', dkimRecords.length ? dkimRecords.join('\n') : 'No records found for common selectors (selector names vary by sender)');
            dkimCard.style.gridColumn = '1 / -1'; results.appendChild(dkimCard);

            lastEmailReportText = [
                `Email: ${raw}`,
                `Deliverable MX: ${deliverable ? 'Yes' : 'No'}`,
                `Domain: ${domain}`,
                `Typo Suggestion: ${suggestedDomain || 'None'}`,
                `Disposable: ${isDisposable ? 'Yes' : 'No'}`,
                `MX Records:\n${mxRecords.join('\n') || 'None'}`,
                `TXT: ${txtRecords.join(' | ') || 'None'}`,
                `SPF: ${spfRecord}`,
                `DMARC: ${dmarcRecord}`,
                `NS: ${nsRecords.join(', ') || 'None'}`,
                `A: ${aRecords.join(', ') || 'None'}`,
                `AAAA: ${aaaaRecords.join(', ') || 'None'}`,
                `CAA: ${caaRecords.join(', ') || 'None'}`,
                `DKIM (common selectors): ${dkimRecords.join(' | ') || 'No common selector records'}`
            ].join('\n');
            if (copyAllEmailBtn) copyAllEmailBtn.disabled = false;
        }

        const emailVerifyBtn = document.getElementById('emailVerifyBtn');
        const emailVerifyInput = document.getElementById('emailVerifyInput');
        if (emailVerifyBtn) {
            emailVerifyBtn.addEventListener('click', (e) => {
                e.preventDefault();
                runEmailVerification();
            });
        }
        if (emailVerifyInput) {
            emailVerifyInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    runEmailVerification();
                }
            });
        }

        // ── Shared GeoIP + Proxy/VPN/Tor Intelligence Helper ─────────────
        const HOSTING_KEYWORDS = /(amazon|aws|google|microsoft|azure|digitalocean|linode|akamai|vultr|ovh|hetzner|cloudflare|oracle|fastly|choopa|leaseweb|contabo|m247|datacamp|cdn77|psychz|quadranet|server|hosting|vps|cloud|colocation)/i;
        const VPN_KEYWORDS = /(nordvpn|expressvpn|mullvad|proton|surfshark|private internet access|pia|windscribe|cyberghost|vyprvpn|ipvanish|hide\.me|tunnelbear|warp|vpn)/i;

        function isValidIpv4(ip) {
            // Real-life IPv4: exactly 4 octets, each integer 0–255 (no leading junk).
            if (typeof ip !== 'string') return false;
            const s = ip.trim();
            if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return false;
            return s.split('.').every(part => {
                if (!/^\d{1,3}$/.test(part)) return false;
                if (part.length > 1 && part.startsWith('0')) return false; // reject 01.02.03.04 style
                const n = Number(part);
                return Number.isInteger(n) && n >= 0 && n <= 255;
            });
        }
        function isValidIpv6(ip) {
            if (typeof ip !== 'string') return false;
            const s = ip.trim();
            // Practical IPv6 check (not every edge case, but blocks garbage)
            if (s.length < 2 || s.length > 45 || !/^[0-9a-fA-F:]+$/.test(s)) return false;
            if ((s.match(/::/g) || []).length > 1) return false;
            const halves = s.split('::');
            const checkSide = (side) => !side ? true : side.split(':').every(h => h.length > 0 && h.length <= 4 && /^[0-9a-fA-F]+$/.test(h));
            return halves.length <= 2 && halves.every(checkSide);
        }
        function isValidIpAddress(ip) {
            return isValidIpv4(ip) || isValidIpv6(ip);
        }
        function isPrivateOrReservedIp(ip) {
            if (!ip) return true;
            if (ip.includes(':')) {
                if (!isValidIpv6(ip)) return true;
                const low = ip.toLowerCase();
                return low === '::1' || low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd');
            }
            if (!isValidIpv4(ip)) return true;
            const parts = ip.split('.').map(Number);
            const [a, b] = parts;
            if (a === 10 || a === 127 || a === 0) return true;
            if (a === 172 && b >= 16 && b <= 31) return true;
            if (a === 192 && b === 168) return true;
            if (a === 169 && b === 254) return true;
            if (a === 100 && b >= 64 && b <= 127) return true;
            if (a >= 224) return true; // multicast / reserved
            return false;
        }

        async function fetchFullIpIntelligence(ip) {
            // Browser-safe public GeoIP sources. ip-api.com's free endpoint is HTTP-only,
            // so it is skipped on HTTPS pages to avoid mixed-content failures.
            const useWho = !voidLookup || voidLookup.useIpwho !== false;
            const useApi = !voidLookup || voidLookup.useIpapi !== false;
            const useApiCom = (!voidLookup || voidLookup.useIpApiCom !== false) && location.protocol !== 'https:';
            const useGeojs = !voidLookup || voidLookup.useGeojs !== false;
            const useIpinfo = !voidLookup || voidLookup.useIpinfo !== false;
            const usePtr = !voidLookup || voidLookup.usePtr !== false;
            const safeJson = async (url, timeout = 6500) => {
                const response = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, timeout);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.json();
            };
            const tasks = await Promise.allSettled([
                useWho ? safeJson(`https://ipwho.is/${encodeURIComponent(ip)}`) : Promise.resolve(null),
                useApi ? safeJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`) : Promise.resolve(null),
                useApiCom ? safeJson(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,continent,continentCode,country,countryCode,region,regionName,city,zip,lat,lon,timezone,offset,currency,isp,org,as,asname,reverse,mobile,proxy,hosting,query`) : Promise.resolve(null),
                useGeojs ? safeJson(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`) : Promise.resolve(null),
                useIpinfo ? safeJson(`https://ipinfo.io/${encodeURIComponent(ip)}/json`) : Promise.resolve(null),
                usePtr ? resolveReversePtr(ip) : Promise.resolve(null)
            ]);
            const [whoRes, ipapiRes, ipApiRes, geoRes, ipinfoRes, ptrRes] = tasks;
            const w = whoRes.status === 'fulfilled' && whoRes.value?.success !== false ? whoRes.value : null;
            const a = ipapiRes.status === 'fulfilled' && !ipapiRes.value?.error ? ipapiRes.value : null;
            const p = ipApiRes.status === 'fulfilled' && ipApiRes.value?.status === 'success' ? ipApiRes.value : null;
            const g = geoRes.status === 'fulfilled' && geoRes.value?.ip ? geoRes.value : null;
            const i = ipinfoRes.status === 'fulfilled' && ipinfoRes.value?.ip ? ipinfoRes.value : null;
            const ptr = ptrRes.status === 'fulfilled' ? ptrRes.value : null;
            const sec = w?.security || {};
            const orgStr = [w?.connection?.isp, w?.connection?.org, a?.org, p?.isp, p?.org, g?.organization_name, g?.organization, i?.org, ptr].filter(Boolean).join(' ');
            const isVpn = Boolean(sec.vpn) || Boolean(p?.proxy) && /vpn/i.test(orgStr) || VPN_KEYWORDS.test(orgStr);
            const isProxy = Boolean(sec.proxy) || Boolean(p?.proxy);
            const isTor = Boolean(sec.tor);
            const isHosting = Boolean(sec.hosting) || Boolean(p?.hosting) || HOSTING_KEYWORDS.test(orgStr);
            const isMobile = Boolean(p?.mobile) || /mobile|cellular|wireless|lte|5g|t-mobile|verizon|at&t|vodafone|telefonica|orange/i.test(orgStr);
            const isAnycast = Boolean(w?.connection?.type === 'anycast' || /cloudflare|google|quad9|opendns/i.test(orgStr));
            const asnFromText = value => String(value || '').match(/\bAS\d+\b/i)?.[0] || '';
            const asn = w?.connection?.asn ? `AS${w.connection.asn}` : (a?.asn || (p?.as ? String(p.as).split(' ')[0] : '') || (g?.asn ? `AS${g.asn}` : '') || asnFromText(i?.org) || 'Unknown');
            const coords = (value, alt) => {
                const n = Number(value ?? alt);
                return Number.isFinite(n) ? n : null;
            };
            const ipinfoLoc = String(i?.loc || '').split(',');
            const firstNumber = (...values) => {
                for (const value of values) {
                    if (value === null || value === undefined || String(value).trim() === '') continue;
                    const number = Number(value);
                    if (Number.isFinite(number)) return number;
                }
                return null;
            };
            const lat = firstNumber(w?.latitude, a?.latitude, g?.latitude, ipinfoLoc[0], p?.lat);
            const lon = firstNumber(w?.longitude, a?.longitude, g?.longitude, ipinfoLoc[1], p?.lon);
            const city = w?.city || a?.city || g?.city || i?.city || p?.city || 'Unknown';
            const region = w?.region || a?.region || g?.region || i?.region || p?.regionName || 'Unknown';
            const country = w?.country || a?.country_name || g?.country || (i?.country ? i.country : '') || p?.country || 'Unknown';
            const cityValues = [...new Set([w?.city, a?.city, g?.city, i?.city, p?.city].filter(Boolean).map(x => String(x).toLowerCase()))];
            const countryValues = [...new Set([w?.country, a?.country_name, g?.country, i?.country, p?.country].filter(Boolean).map(x => String(x).toLowerCase()))];
            const privacyDataAvailable = Boolean(w?.security || p);
            const sources = [w && 'ipwho.is', a && 'ipapi.co', g && 'GeoJS', i && 'IPinfo public', p && 'ip-api.com (HTTP)', ptr && 'DNS PTR'].filter(Boolean);
            if (!sources.length) {
                const failures = tasks.map((item, index) => item.status === 'rejected' ? `${['ipwho.is','ipapi.co','ip-api.com','GeoJS','IPinfo','PTR'][index]}: ${item.reason?.message || 'failed'}` : '').filter(Boolean);
                throw new Error(`All IP intelligence sources failed. ${failures.join(' · ') || 'No source returned usable data.'}`);
            }
            return {
                ip,
                type: w?.type || (ip.includes(':') ? 'IPv6' : 'IPv4'),
                city, region, country,
                countryCode: w?.country_code || a?.country_code || g?.country_code || i?.country || p?.countryCode || '',
                continent: w?.continent || a?.continent_code || g?.continent_code || p?.continent || 'Unknown',
                capital: w?.capital || a?.country_capital || '—',
                isEu: w?.is_eu ?? a?.in_eu ?? false,
                postal: w?.postal || a?.postal || i?.postal || p?.zip || '—',
                lat, lon,
                locationAccuracyKm: g?.accuracy ?? null,
                timezone: w?.timezone?.id || a?.timezone || g?.timezone || i?.timezone || p?.timezone || 'Unknown',
                utcOffset: w?.timezone?.utc || a?.utc_offset || (p?.offset != null ? String(p.offset) : ''),
                currentTime: w?.timezone?.current_time || '',
                asn,
                isp: w?.connection?.isp || a?.org || g?.organization_name || i?.org || p?.isp || 'Unknown',
                org: w?.connection?.org || a?.org || g?.organization_name || i?.org || p?.org || 'Unknown',
                domain: w?.connection?.domain || i?.hostname || '',
                network: a?.network || '—',
                callingCode: w?.calling_code ? `+${w.calling_code}` : (a?.country_calling_code || '—'),
                currency: w?.currency ? `${w.currency.name} (${w.currency.code} ${w.currency.symbol})` : (a?.currency_name ? `${a.currency_name} (${a.currency})` : (p?.currency || '—')),
                languages: a?.languages || '—',
                ptr: ptr || p?.reverse || 'No PTR record',
                privacyDataAvailable,
                locationDisagreement: cityValues.length > 1 || countryValues.length > 1,
                security: { isVpn, isProxy, isTor, isHosting, isMobile, isAnycast },
                sources
            };
        }

        async function resolveReversePtr(ip) {
            try {
                if (ip.includes(':')) return null;
                const rev = ip.split('.').reverse().join('.') + '.in-addr.arpa';
                const data = await queryCloudflareDns(rev, 'PTR');
                const ans = (data.Answer || []).find(a => a.type === 12);
                return ans ? ans.data.replace(/\.$/, '') : null;
            } catch (_) {
                return null;
            }
        }

        function buildGeoMapCard(lat, lon, labelText) {
            const box = document.createElement('div');
            box.className = 'tracer-map-box';
            const header = document.createElement('div');
            header.className = 'tracer-map-header';
            const span = document.createElement('span');
            span.textContent = `Geo Location · ${labelText} (${Number(lat).toFixed(4)}, ${Number(lon).toFixed(4)})`;
            const extLink = document.createElement('a');
            extLink.href = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(lat)}&mlon=${encodeURIComponent(lon)}#map=11/${encodeURIComponent(lat)}/${encodeURIComponent(lon)}`;
            extLink.target = '_blank';
            extLink.rel = 'noopener noreferrer';
            extLink.className = 'spikey-close-btn';
            extLink.style.cssText = 'text-decoration:none;padding:3px 9px;font-size:11px;';
            extLink.textContent = 'Open Map ↗';
            header.appendChild(span);
            header.appendChild(extLink);

            const d = 0.08;
            const bbox = `${lon - d}%2C${lat - d}%2C${lon + d}%2C${lat + d}`;
            const iframe = document.createElement('iframe');
            iframe.className = 'tracer-map-frame';
            iframe.loading = 'lazy';
            iframe.referrerPolicy = 'no-referrer';
            iframe.title = 'IP Geolocation Map';
            iframe.src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${encodeURIComponent(lat)}%2C${encodeURIComponent(lon)}`;

            box.appendChild(header);
            box.appendChild(iframe);
            return box;
        }

        // ── Email Header & IP Tracer ─────────────────────────────────────
        const copyAllTracerBtn = document.getElementById('copyAllTracerBtn');
        const tracerSampleBtn = document.getElementById('tracerSampleBtn');
        const tracerRunBtn = document.getElementById('tracerRunBtn');
        const tracerHeaderInput = document.getElementById('tracerHeaderInput');
        let lastTracerReportText = '';

        if (copyAllTracerBtn) {
            copyAllTracerBtn.addEventListener('click', () => copyTextSafe(lastTracerReportText, copyAllTracerBtn, 'Copy Trace'));
        }

        const SAMPLE_EMAIL_HEADER = `Return-Path: <alerts@github.com>
Received: from mx.google.com by mail-sor-f41.google.com with ESMTPS id k19-20020a05620a1953; Thu, 26 Nov 2026 01:02:14 -0800 (PST)
Received: from out-27.smtp.github.com (out-27.smtp.github.com [192.30.252.208]) by mx.google.com with ESMTPS id x12-20020a056214230c; Thu, 26 Nov 2026 01:02:13 -0800 (PST)
Received: from worker-internal.github.net (10.48.12.9) by out-27.smtp.github.com with ESMTP; Thu, 26 Nov 2026 09:02:12 +0000
Authentication-Results: mx.google.com; dkim=pass header.i=@github.com; spf=pass smtp.mailfrom=alerts@github.com; dmarc=pass
From: GitHub <noreply@github.com>
Subject: [GitHub] New sign-in detected`;

        if (tracerSampleBtn && tracerHeaderInput) {
            tracerSampleBtn.addEventListener('click', () => {
                tracerHeaderInput.value = SAMPLE_EMAIL_HEADER;
                runEmailIpTrace();
            });
        }

        function extractIpsFromString(str) {
            const v4 = str.match(/\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g) || [];
            const v6 = str.match(/\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}\b/g) || [];
            return Array.from(new Set([...v4, ...v6]));
        }

        async function runEmailIpTrace() {
            const results = document.getElementById('tracerResults');
            if (!tracerHeaderInput || !results) return;
            const raw = tracerHeaderInput.value.trim();
            results.innerHTML = '';
            lastTracerReportText = '';
            if (copyAllTracerBtn) copyAllTracerBtn.disabled = true;

            if (!raw) {
                results.appendChild(renderSnowflakeCard('Empty Input', 'Paste raw email headers or an IPv4/IPv6 address above.'));
                return;
            }

            const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
            const lines = unfolded.split(/\r?\n/);
            const receivedHeaders = lines.filter(l => /^Received:/i.test(l)).reverse();
            const origIpHeader = lines.find(l => /^(X-Originating-IP|X-Sender-IP|X-Real-IP):/i.test(l));
            const authHeader = lines.find(l => /^Authentication-Results:/i.test(l));
            const fromHeader = lines.find(l => /^From:/i.test(l));

            const hops = receivedHeaders.map((line, idx) => {
                const ips = extractIpsFromString(line);
                const publicIp = ips.find(ip => !isPrivateOrReservedIp(ip)) || ips[0] || 'No IP';
                const byMatch = line.match(/\bby\s+([^\s;()]+)/i);
                const fromMatch = line.match(/\bfrom\s+([^\s;()]+)/i);
                return {
                    hop: idx + 1,
                    from: fromMatch ? fromMatch[1] : 'unknown',
                    by: byMatch ? byMatch[1] : 'unknown',
                    ip: publicIp,
                    raw: line.replace(/^Received:\s*/i, '')
                };
            });

            let targetIp = null;
            if (origIpHeader) {
                const ips = extractIpsFromString(origIpHeader);
                targetIp = ips.find(ip => !isPrivateOrReservedIp(ip)) || ips[0] || null;
            }
            if (!targetIp && hops.length > 0) {
                for (const h of hops) {
                    const ips = extractIpsFromString(h.raw);
                    const pub = ips.find(ip => !isPrivateOrReservedIp(ip));
                    if (pub) { targetIp = pub; break; }
                }
            }
            if (!targetIp) {
                const allIps = extractIpsFromString(raw);
                targetIp = allIps.find(ip => !isPrivateOrReservedIp(ip)) || allIps[0] || null;
            }

            if (!targetIp) {
                results.appendChild(renderSnowflakeCard('No IP Found', 'Could not extract any IPv4 or IPv6 address from the pasted text.'));
                return;
            }

            if (fromHeader) {
                const fCard = renderSnowflakeCard('Sender (From)', fromHeader.replace(/^From:\s*/i, ''));
                fCard.style.gridColumn = '1 / -1';
                results.appendChild(fCard);
            }
            if (authHeader) {
                const aCard = renderSnowflakeCard('Authentication Results', authHeader.replace(/^Authentication-Results:\s*/i, ''));
                aCard.style.gridColumn = '1 / -1';
                results.appendChild(aCard);
            }

            let traceIpIntelSummary = '';
            if (isPrivateOrReservedIp(targetIp)) {
                traceIpIntelSummary = `${targetIp} is private/reserved; no public GeoIP dossier is available.`;
                results.appendChild(renderSnowflakeCard('Originating IP', `${targetIp} (Private / Internal RFC1918)`));
            } else {
                const intel = await fetchFullIpIntelligence(targetIp);
                const { isVpn, isProxy, isTor, isHosting } = intel.security;
                const flags = [
                    isVpn ? 'VPN Detected' : null,
                    isProxy ? 'Proxy Detected' : null,
                    isTor ? 'Tor Exit Node' : null,
                    isHosting ? 'Datacenter / Hosting' : null
                ].filter(Boolean);

                if (intel.lat !== null && intel.lon !== null) {
                    results.appendChild(buildGeoMapCard(intel.lat, intel.lon, `${intel.city}, ${intel.country}`));
                }

                results.appendChild(renderSnowflakeCard('Originating Public IP', `${intel.ip} (${intel.type})`));
                results.appendChild(renderSnowflakeCard('Proxy / VPN / Hosting', flags.length ? flags.join(' · ') : 'Clean Residential / Direct IP'));
                results.appendChild(renderSnowflakeCard('Location', `${intel.city}, ${intel.region}, ${intel.country}`));
                results.appendChild(renderSnowflakeCard('ASN & ISP', `${intel.asn} · ${intel.isp}`));
                results.appendChild(renderSnowflakeCard('Reverse DNS (PTR)', intel.ptr));
                results.appendChild(renderSnowflakeCard('Data sources & precision', `${intel.sources.join(' · ')}\n${intel.locationAccuracyKm ? `GeoJS location radius: about ${intel.locationAccuracyKm} km. ` : ''}${intel.locationDisagreement ? 'Providers disagree on the city/country; treat the location as approximate.' : 'Location values were consistent across the providers that returned data.'}\nVPN/proxy/Tor badges are only shown as 'Not flagged' when a provider returned privacy-detection fields; otherwise they stay Unknown.`));
                results.appendChild(renderSnowflakeCard('Timezone', `${intel.timezone} (${intel.utcOffset})`));
                traceIpIntelSummary = [
                    `IP: ${intel.ip} (${intel.type})`, `Security: VPN=${isVpn}, Proxy=${isProxy}, Tor=${isTor}, Hosting=${isHosting}`,
                    `ASN: ${intel.asn}`, `ISP: ${intel.isp}`, `PTR: ${intel.ptr}`,
                    `Location: ${intel.city}, ${intel.region}, ${intel.country}`, `Coordinates: ${intel.lat}, ${intel.lon}`,
                    `Timezone: ${intel.timezone} (${intel.utcOffset})`
                ].join('\n');
            }

            if (hops.length > 0) {
                const hopLines = hops.map(h => `Hop ${h.hop}: ${h.from} [${h.ip}] → ${h.by}`).join('\n');
                const hopCard = renderSnowflakeCard(`Chronological Relay Hops (${hops.length})`, hopLines);
                hopCard.style.gridColumn = '1 / -1';
                results.appendChild(hopCard);

                const timeline = document.createElement('div');
                timeline.className = 'hop-chain';
                const timelineTitle = document.createElement('div');
                timelineTitle.className = 'ddg-result-url';
                timelineTitle.textContent = 'Interactive relay timeline · dates are parsed from untrusted header text';
                timeline.appendChild(timelineTitle);
                let previousTime = null;
                hops.forEach((hop, index) => {
                    const afterSemi = hop.raw.split(';').slice(1).join(';').trim();
                    const parsedTime = afterSemi ? new Date(afterSemi) : null;
                    const validTime = parsedTime && !Number.isNaN(parsedTime.getTime());
                    const delta = validTime && previousTime !== null ? Math.max(0, parsedTime.getTime() - previousTime) : null;
                    const role = index === 0 ? 'Origin-side relay' : (/\b(mx|mail)\b/i.test(hop.by) ? 'MX edge' : (/\b(smtp|submission|outbound)\b/i.test(`${hop.from} ${hop.by}`) ? 'Submission relay' : 'Mail relay'));
                    const node = document.createElement('div');
                    node.className = 'hop-node';
                    const head = document.createElement('div');
                    head.className = 'hop-node-head';
                    const left = document.createElement('span'); left.textContent = `Hop ${hop.hop} · ${role}`;
                    const right = document.createElement('span'); right.className = 'sf-badge-pill source'; right.textContent = delta === null ? 'Delta unavailable' : `+${(delta / 1000).toFixed(1)}s`;
                    head.append(left, right);
                    const meta = document.createElement('div'); meta.className = 'hop-node-meta';
                    meta.textContent = `${hop.from} [${hop.ip}] → ${hop.by}${validTime ? ` · ${parsedTime.toISOString()}` : ' · timestamp not parsed'}`;
                    node.append(head, meta);
                    timeline.appendChild(node);
                    if (validTime) previousTime = parsedTime.getTime();
                    if (index < hops.length - 1) { const connector = document.createElement('div'); connector.className = 'hop-connector'; timeline.appendChild(connector); }
                });
                results.appendChild(timeline);
            }

            lastTracerReportText = [
                `Originating IP: ${targetIp}`,
                fromHeader || '',
                authHeader || '',
                traceIpIntelSummary ? `IP Intelligence:\n${traceIpIntelSummary}` : '',
                hops.length ? `Relay Hops (header-derived):\n${hops.map(h => { const t=h.raw.split(';').slice(1).join(';').trim(); const d=t ? new Date(t) : null; const stamp=d && !Number.isNaN(d.getTime()) ? d.toISOString() : 'timestamp unavailable'; return `Hop ${h.hop}: ${h.from} [${h.ip}] -> ${h.by} | ${stamp} | Raw: ${h.raw}`; }).join('\n')}` : ''
            ].filter(Boolean).join('\n');
            if (copyAllTracerBtn) copyAllTracerBtn.disabled = false;
        }

        if (tracerRunBtn) {
            tracerRunBtn.addEventListener('click', (e) => {
                e.preventDefault();
                runEmailIpTrace();
            });
        }

        // ── Dedicated IP Intel & Geo Location Page ───────────────────────
        const ipIntelInput = document.getElementById('ipIntelInput');
        const ipIntelRunBtn = document.getElementById('ipIntelRunBtn');
        const ipIntelMyIpBtn = document.getElementById('ipIntelMyIpBtn');
        const copyAllIpIntelBtn = document.getElementById('copyAllIpIntelBtn');
        let lastIpIntelReportText = '';

        if (copyAllIpIntelBtn) {
            copyAllIpIntelBtn.addEventListener('click', () => copyTextSafe(lastIpIntelReportText, copyAllIpIntelBtn, 'Copy All'));
        }

        async function runIpIntelLookup(forcedTarget = null) {
            const results = document.getElementById('ipIntelResults');
            if (!ipIntelInput || !results) return;
            let query = (forcedTarget !== null ? forcedTarget : ipIntelInput.value).trim();
            results.innerHTML = '';
            lastIpIntelReportText = '';
            if (copyAllIpIntelBtn) copyAllIpIntelBtn.disabled = true;

            try {
                let targetIp = query;
                if (!targetIp) {
                    const myRes = await fetchWithTimeout('https://api64.ipify.org?format=json', {}, 5500);
                    const myData = await myRes.json();
                    targetIp = myData.ip;
                    ipIntelInput.value = targetIp;
                } else if (isValidIpAddress(targetIp)) {
                    targetIp = targetIp.trim();
                } else if (/^[0-9.]+$/.test(targetIp) && !isValidIpv4(targetIp)) {
                    throw new Error('Invalid IPv4 address. Each octet must be an integer from 0 to 255 (example: 8.8.8.8).');
                } else if (targetIp.includes(':') && !isValidIpv6(targetIp)) {
                    throw new Error('Invalid IPv6 address format.');
                } else {
                    const cleanHost = targetIp.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
                    const dns = await queryCloudflareDns(cleanHost, 'A');
                    const ans = (dns.Answer || []).find(a => a.type === 1);
                    if (!ans) throw new Error(`Could not resolve DNS A record for "${cleanHost}".`);
                    targetIp = ans.data;
                    if (!isValidIpv4(targetIp)) throw new Error('DNS returned an invalid IPv4 address.');
                }

                if (isPrivateOrReservedIp(targetIp)) {
                    results.appendChild(renderSnowflakeCard('Private / Reserved IP', `${targetIp} is a local or reserved address with no public GeoIP record.`));
                    return;
                }

                const loadingCard = renderSnowflakeCard('Inspecting IP', `Resolving GeoIP, ASN, PTR & Proxy/VPN intelligence for ${targetIp}…`);
                loadingCard.style.gridColumn = '1 / -1';
                results.appendChild(loadingCard);

                const intel = await fetchFullIpIntelligence(targetIp);
                results.innerHTML = '';

                const { isVpn, isProxy, isTor, isHosting, isMobile, isAnycast } = intel.security;
                const badgeCard = document.createElement('div');
                badgeCard.className = 'ddg-result-card';
                badgeCard.style.gridColumn = '1 / -1';
                const ipHeading = document.createElement('div');
                ipHeading.style.cssText = 'font-size:19px;font-weight:700;color:#faf5ff;margin-bottom:8px;';
                ipHeading.textContent = `${intel.ip} · ${intel.city}, ${intel.country}`;
                const pills = document.createElement('div');
                pills.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;';
                [
                    [intel.type, 'source'],
                    [isVpn ? 'VPN: Detected' : intel.privacyDataAvailable ? 'VPN: Not flagged' : 'VPN: Unknown', isVpn ? 'warn' : intel.privacyDataAvailable ? 'ok' : ''],
                    [isProxy ? 'Proxy: Detected' : intel.privacyDataAvailable ? 'Proxy: Not flagged' : 'Proxy: Unknown', isProxy ? 'warn' : intel.privacyDataAvailable ? 'ok' : ''],
                    [isTor ? 'Tor: Detected' : intel.privacyDataAvailable ? 'Tor: Not flagged' : 'Tor: Unknown', isTor ? 'warn' : intel.privacyDataAvailable ? 'ok' : ''],
                    [isHosting ? 'Hosting / Datacenter' : 'Non-Datacenter', isHosting ? 'warn' : 'ok'],
                    isMobile ? ['Mobile Carrier', ''] : null,
                    isAnycast ? ['Anycast Network', ''] : null
                ].filter(Boolean).forEach(([txt, cls]) => {
                    const sp = document.createElement('span');
                    sp.className = `sf-badge-pill ${cls}`;
                    sp.textContent = txt;
                    pills.appendChild(sp);
                });
                badgeCard.appendChild(ipHeading);
                badgeCard.appendChild(pills);
                results.appendChild(badgeCard);

                if (intel.lat !== null && intel.lon !== null) {
                    results.appendChild(buildGeoMapCard(intel.lat, intel.lon, `${intel.city}, ${intel.region}, ${intel.country}`));
                }

                results.appendChild(renderSnowflakeCard('ASN & Network Prefix', `${intel.asn} · ${intel.network}`));
                results.appendChild(renderSnowflakeCard('ISP & Organization', `${intel.isp}\n${intel.org}`));
                results.appendChild(renderSnowflakeCard('Reverse DNS (PTR)', intel.ptr));
                results.appendChild(renderSnowflakeCard('Data sources & precision', `${intel.sources.join(' · ')}\n${intel.locationAccuracyKm ? `GeoJS location radius: about ${intel.locationAccuracyKm} km. ` : ''}${intel.locationDisagreement ? 'Providers disagree on the city/country; treat the location as approximate.' : 'Location values were consistent across the providers that returned data.'}\nVPN/proxy/Tor badges are only shown as 'Not flagged' when a provider returned privacy-detection fields; otherwise they stay Unknown.`));
                results.appendChild(renderSnowflakeCard('Associated Domain', intel.domain || '—'));
                results.appendChild(renderSnowflakeCard('City / Region / Postal', `${intel.city}, ${intel.region} (${intel.postal})`));
                results.appendChild(renderSnowflakeCard('Country & Continent', `${intel.country} (${intel.countryCode}) · ${intel.continent}${intel.isEu ? ' · EU' : ''}`));
                results.appendChild(renderSnowflakeCard('Coordinates', `${intel.lat}, ${intel.lon}`));
                results.appendChild(renderSnowflakeCard('Timezone & Local Time', `${intel.timezone} (${intel.utcOffset})\n${intel.currentTime}`));
                results.appendChild(renderSnowflakeCard('Currency & Calling Code', `${intel.currency} · ${intel.callingCode}`));
                results.appendChild(renderSnowflakeCard('Capital & Languages', `${intel.capital} · ${intel.languages}`));

                lastIpIntelReportText = [
                    `IP Address: ${intel.ip} (${intel.type})`,
                    `Security Flags: VPN=${isVpn}, Proxy=${isProxy}, Tor=${isTor}, Hosting=${isHosting}`,
                    `ASN / Prefix: ${intel.asn} (${intel.network})`,
                    `ISP / Org: ${intel.isp} / ${intel.org}`,
                    `Reverse DNS (PTR): ${intel.ptr}`,
                    `Location: ${intel.city}, ${intel.region}, ${intel.country} (${intel.postal})`,
                    `Coordinates: ${intel.lat}, ${intel.lon}`,
                    `Timezone / Local Time: ${intel.timezone} (${intel.utcOffset}) · ${intel.currentTime}`,
                    `Currency / Calling Code: ${intel.currency} · ${intel.callingCode}`,
                    `Capital / Languages: ${intel.capital} · ${intel.languages}`,
                    `Country / Continent: ${intel.country} (${intel.countryCode}) · ${intel.continent}`
                ].join('\n');
                if (copyAllIpIntelBtn) copyAllIpIntelBtn.disabled = false;
            } catch (err) {
                results.innerHTML = '';
                results.appendChild(renderSnowflakeCard('IP Lookup Error', err && err.message ? err.message : String(err)));
            }
        }

        if (ipIntelRunBtn) {
            ipIntelRunBtn.addEventListener('click', (e) => {
                e.preventDefault();
                runIpIntelLookup();
            });
        }
        if (ipIntelMyIpBtn) {
            ipIntelMyIpBtn.addEventListener('click', () => {
                if (ipIntelInput) ipIntelInput.value = '';
                runIpIntelLookup('');
            });
        }
        if (ipIntelInput) {
            ipIntelInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    runIpIntelLookup();
                }
            });
        }

        // ── Theme & Look Modifiers Bindings ──────────────────────────────
        const voidCameraPreset = document.getElementById('voidCameraPreset');
        if (voidCameraPreset) {
            try { voidCameraPreset.value = localStorage.getItem('void-camera-preset') || 'default'; } catch (_) {}
            setVoidCameraPreset(voidCameraPreset.value);
            voidCameraPreset.addEventListener('change', () => {
                setVoidCameraPreset(voidCameraPreset.value);
                try { localStorage.setItem('void-camera-preset', voidCameraPreset.value); } catch (_) {}
            });
        }
        const themeSearchInput = document.getElementById('themeSearchInput');
        if (themeSearchInput) {
            themeSearchInput.addEventListener('input', () => renderThemeGrid(themeSearchInput.value));
        }
        function bindMod(id, key) {
            const el = document.getElementById(id);
            const out = document.getElementById(id + 'Out');
            if (!el) return;
            el.addEventListener('input', () => {
                lookMods[key] = parseFloat(el.value);
                if (out) out.textContent = lookMods[key].toFixed(2);
                applyLookMods();
                try { localStorage.setItem('void-look-mods', JSON.stringify(lookMods)); } catch (_) {}
            });
        }
        bindMod('modDiskBright', 'diskBright');
        bindMod('modFlowSpeed', 'flowSpeed');
        bindMod('modGlow', 'glow');
        bindMod('modDiskTilt', 'diskTilt');
        bindMod('modStarDim', 'starDim');
        try {
            const savedMods = JSON.parse(localStorage.getItem('void-look-mods') || 'null');
            if (savedMods && typeof savedMods === 'object') {
                Object.assign(lookMods, savedMods);
                ['diskBright', 'flowSpeed', 'glow', 'diskTilt', 'starDim'].forEach(k => {
                    const map = { diskBright: 'modDiskBright', flowSpeed: 'modFlowSpeed', glow: 'modGlow', diskTilt: 'modDiskTilt', starDim: 'modStarDim' };
                    const el = document.getElementById(map[k]);
                    const out = document.getElementById(map[k] + 'Out');
                    if (el) el.value = lookMods[k];
                    if (out) out.textContent = Number(lookMods[k]).toFixed(2);
                });
            }
        } catch (_) {}
        try {
            const savedTheme = localStorage.getItem('void-theme') || 'nebula';
            applyVoidTheme(savedTheme);
        } catch (_) {
            applyVoidTheme('nebula');
        }
        closeDdgBtn.addEventListener('click', openHomeView);
        ddgCloseDot.addEventListener('click', openHomeView);
        ddgMinDot.addEventListener('click', openHomeView);
        ddgMaxDot.addEventListener('click', () => ddgWindow.classList.toggle('is-maximized'));

        // ─── CSINT — Safe DOM Web Search ────────────────────────
        const GOOGLE_CSE_API_KEY = '';
        const GOOGLE_CSE_CX = '';

        function nebulaSetThoughts(text) {
            if (!nebulaAiThoughts) return;
            nebulaAiThoughts.replaceChildren();
            const node = document.createElement('div'); node.className = 'msg-text';
            renderMarkdownInto(node, text);
            nebulaAiThoughts.appendChild(node);
        }
        function nebulaBuildContextPrompt(page, extracted) {
            return [
                'You are Spikey AI inside the K1ng Sp1k3y Void in-app browser. Give a concise user-facing analysis, NOT private chain-of-thought.',
                'Summarize what this public page appears to be, identify useful visible facts, note what cannot be verified, and suggest safe next steps. Do not claim to have read hidden or blocked content. Do not infer personal identity from a name match.',
                `Page URL: ${page.url}`,
                `Page label: ${page.title || 'Untitled page'}`,
                `Source context: ${page.source || 'CSINT'}`,
                `Search/query context: ${page.query || 'None supplied'}`,
                `Provided result snippet: ${page.snippet || 'None supplied'}`,
                `Page readability: ${extracted.readable ? 'The browser was able to fetch and read public HTML metadata/text.' : 'The browser could not read the page contents (likely CORS, access controls, or framing restrictions).'}`,
                `Page title: ${extracted.title || 'Unavailable'}`,
                `Meta description: ${extracted.description || 'Unavailable'}`,
                `Readable page text: ${(extracted.text || 'No page text was available.').slice(0, 7000)}`,
                'Format with short headings: Summary, Visible signals, Confidence/limits, Next steps.'
            ].join('\n\n');
        }
        async function runNebulaPageThoughts(requestId = nebulaThoughtRequest) {
            const page = nebulaCurrentPage;
            if (!page || !nebulaAiThoughts) return;
            nebulaSetThoughts('Spikey AI is reading available public page details…');
            const sdk = await waitForPuter(10000);
            if (!(sdk?.ai && typeof sdk.ai.chat === 'function')) {
                nebulaSetThoughts('Puter.js did not load, so Spikey AI cannot analyze this page yet. Check your connection or content blocker and reload.');
                return;
            }
            let extracted = { readable: false, title: '', description: '', text: '' };
            try {
                const response = await fetchWithTimeout(page.url, { credentials: 'omit', headers: { Accept: 'text/html,application/xhtml+xml' } }, 6500);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const type = response.headers.get('content-type') || '';
                if (type && !/html|xhtml|text\/plain/i.test(type)) throw new Error(`The page returned ${type}, not readable HTML.`);
                const html = (await response.text()).slice(0, 900000);
                const doc = new DOMParser().parseFromString(html, 'text/html');
                const meta = selector => doc.querySelector(selector)?.getAttribute('content') || '';
                extracted.title = (doc.title || '').trim();
                extracted.description = meta('meta[name="description"]') || meta('meta[property="og:description"]');
                const body = doc.body?.innerText || doc.body?.textContent || '';
                extracted.text = body.replace(/\s+/g, ' ').trim().slice(0, 7000);
                extracted.readable = Boolean(extracted.title || extracted.description || extracted.text);
            } catch (error) {
                extracted.readable = false;
                extracted.text = '';
                extracted.description = formatPuterError(error);
            }
            if (requestId !== nebulaThoughtRequest || page !== nebulaCurrentPage) return;
            try {
                const prompt = nebulaBuildContextPrompt(page, extracted);
                const model = normalizePuterModelId(selectedModel || fullModelSelect?.value || 'gpt-5.4-nano');
                const response = await spikeyPuterChat(prompt, false, { model, stream: false, normalize: true, fallback: true });
                const answer = extractPuterResponseText(response);
                if (!answer.trim()) throw new Error('The selected model returned no readable analysis.');
                if (requestId === nebulaThoughtRequest && page === nebulaCurrentPage) nebulaSetThoughts(answer);
            } catch (error) {
                if (requestId === nebulaThoughtRequest && page === nebulaCurrentPage) {
                    const reason = formatPuterError(error);
                    nebulaSetThoughts(`Spikey AI could not analyze this page: ${reason}\n\nThe site URL and any supplied search snippet are still visible. Try Analyze Again or Continue in Spikey AI.`);
                }
            }
        }
        async function enrichLinkIntel(target, context = {}) {
            const host = target.hostname;
            const lines = [
                'Link intel · ' + target.href,
                'Title: ' + (context.title || host),
                'Source: ' + (context.source || 'CSINT'),
                ''
            ];
            try {
                const tasks = [];
                // DNS A / AAAA
                tasks.push(queryCloudflareDns(host, 'A').then(d => {
                    const a = (d?.Answer || []).filter(r => r.type === 1).map(r => r.data);
                    lines.push('A: ' + (a.slice(0, 6).join(', ') || 'none'));
                    return a[0] || null;
                }).catch(() => { lines.push('A: lookup failed'); return null; }));
                tasks.push(queryCloudflareDns(host, 'AAAA').then(d => {
                    const aaaa = (d?.Answer || []).filter(r => r.type === 28).map(r => r.data);
                    lines.push('AAAA: ' + (aaaa.slice(0, 4).join(', ') || 'none'));
                }).catch(() => lines.push('AAAA: lookup failed')));
                tasks.push(queryCloudflareDns(host, 'MX').then(d => {
                    const mx = (d?.Answer || []).filter(r => r.type === 15).map(r => r.data);
                    lines.push('MX: ' + (mx.slice(0, 4).join(' | ') || 'none'));
                }).catch(() => lines.push('MX: lookup failed')));
                tasks.push(queryCloudflareDns(host, 'TXT').then(d => {
                    const txt = (d?.Answer || []).filter(r => r.type === 16).map(r => r.data).slice(0, 4);
                    lines.push('TXT sample: ' + (txt.join(' | ') || 'none'));
                }).catch(() => lines.push('TXT: lookup failed')));

                const results = await Promise.all(tasks);
                const firstIp = results[0];
                if (firstIp && typeof fetchFullIpIntelligence === 'function') {
                    try {
                        const intel = await fetchFullIpIntelligence(firstIp);
                        lines.push('');
                        lines.push('IP: ' + intel.ip + ' · ' + intel.city + ', ' + intel.region + ', ' + intel.country);
                        lines.push('ASN / ISP: ' + intel.asn + ' · ' + intel.isp);
                        lines.push('Flags: VPN=' + intel.security.isVpn + ' Proxy=' + intel.security.isProxy + ' Hosting=' + intel.security.isHosting);
                        lines.push('PTR: ' + intel.ptr);
                    } catch (_) {
                        lines.push('IP intel: unavailable');
                    }
                }
                // HTTP surface (may fail CORS — still try)
                try {
                    const res = await fetchWithTimeout(target.href, { method: 'GET', mode: 'cors', redirect: 'follow' }, 7000);
                    lines.push('');
                    lines.push('HTTP: ' + res.status + ' ' + (res.statusText || '') + (res.redirected ? ' (redirected)' : ''));
                    lines.push('Final URL: ' + (res.url || target.href));
                    ['server', 'content-type', 'strict-transport-security', 'x-frame-options', 'content-security-policy'].forEach(h => {
                        lines.push(h + ': ' + (res.headers.get(h) || '(hidden/missing)'));
                    });
                } catch (err) {
                    lines.push('');
                    lines.push('HTTP surface: blocked by browser CORS or network (' + (err?.message || err) + ')');
                }
                // RDAP domain
                try {
                    const rdapRes = await fetchWithTimeout('https://rdap.org/domain/' + encodeURIComponent(host.replace(/^www\./, '')), { headers: { Accept: 'application/rdap+json, application/json' } }, 8000);
                    if (rdapRes.ok) {
                        const data = await rdapRes.json();
                        lines.push('');
                        lines.push('RDAP: ' + (data.ldhName || host));
                        if (data.status) lines.push('Status: ' + [].concat(data.status).join(', '));
                        (data.nameservers || []).slice(0, 6).forEach(ns => lines.push('NS: ' + (ns.ldhName || '')));
                    } else {
                        lines.push('RDAP: HTTP ' + rdapRes.status);
                    }
                } catch (_) {
                    lines.push('RDAP: unavailable');
                }
            } catch (err) {
                lines.push('Enrichment error: ' + (err?.message || err));
            }
            const report = lines.join('\n');
            if (typeof csintShowOps === 'function') csintShowOps(report);
            if (typeof csintLog === 'function') csintLog('Link Intel', host, report);
            if (ddgModeStatus) ddgModeStatus.textContent = 'CSINT · opened ' + host + ' in browser · intel loaded';
            return report;
        }

        function openLive(url, context = {}) {
            let target;
            try { target = new URL(String(url || ''), window.location.href); }
            catch (_) { ddgModeStatus.textContent = 'Invalid website URL.'; return false; }
            if (!['http:', 'https:'].includes(target.protocol)) { ddgModeStatus.textContent = 'Only public HTTP/HTTPS pages can be opened here.'; return false; }

            // Real browser tab — not an in-app DuckDuckGo/iframe trap
            const win = window.open(target.href, '_blank', 'noopener,noreferrer');
            if (!win) {
                ddgModeStatus.textContent = 'Popup blocked — allow popups, or use Open Tab ↗';
            }

            openDdgWindow();
            nebulaCurrentPage = { url: target.href, title: context.title || target.hostname, snippet: context.snippet || '', query: context.query || '', source: context.source || 'Public search result' };
            nebulaThoughtRequest++;
            // Keep results visible; show intel panel under CSINT ops
            if (ddgNativeResults) ddgNativeResults.hidden = false;
            if (nebulaSiteIntelView) nebulaSiteIntelView.hidden = true;
            if (ddgExternalLink) { ddgExternalLink.href = target.href; ddgExternalLink.style.display = 'inline-flex'; }
            ddgModeStatus.textContent = 'CSINT · opened ' + target.hostname + ' in your browser · gathering intel…';
            enrichLinkIntel(target, context);
            // Optional Spikey notes (non-blocking)
            try {
                nebulaSetThoughts('Opened in your browser. Public DNS / IP / RDAP intel is loading in CSINT…');
                runNebulaPageThoughts(nebulaThoughtRequest);
            } catch (_) {}
            return true;
        }
        function showNebulaResults() {
            if (nebulaSiteFrame) nebulaSiteFrame.src = 'about:blank';
            if (nebulaSiteIntelView) nebulaSiteIntelView.hidden = true;
            if (ddgNativeResults) ddgNativeResults.hidden = false;
            nebulaCurrentPage = null;
            nebulaThoughtRequest++;
        }
        nebulaBackResultsBtn?.addEventListener('click', showNebulaResults);
        nebulaReloadSiteBtn?.addEventListener('click', () => { if (nebulaCurrentPage) openLive(nebulaCurrentPage.url, nebulaCurrentPage); });
        nebulaAnalyzeAgainBtn?.addEventListener('click', () => runNebulaPageThoughts());
        nebulaContinueChatBtn?.addEventListener('click', () => {
            if (!nebulaCurrentPage) return;
            const page = nebulaCurrentPage;
            const note = nebulaAiThoughts?.innerText || 'No analysis has been produced yet.';
            sendContextToSpikeyAI('Nebula page analysis', `Page: ${page.url}\nTitle: ${page.title}\nSearch context: ${page.query}\nSnippet: ${page.snippet}\nSpikey AI page notes: ${note}\n\nPlease continue the analysis and answer my follow-up.`);
        });

        function showNebulaHome() {
            showNebulaResults();
            ddgExternalLink.href = 'https://www.google.com/';
            ddgModeStatus.textContent = 'CSINT · type a search for real web results · or paste any URL';
            ddgNativeResults.innerHTML = '';

            const wrap = document.createElement('div');
            wrap.style.cssText = 'margin:auto;text-align:center;max-width:580px;padding:28px 16px;';

            const orb = document.createElement('div');
            orb.className = 'orb-badge';
            orb.style.cssText = 'width:52px;height:52px;margin:0 auto 16px auto;';

            const h3 = document.createElement('h3');
            h3.style.cssText = 'margin:0 0 8px 0;font-size:22px;color:#faf5ff;';
            h3.textContent = 'CSINT';

            const p1 = document.createElement('p');
            p1.style.cssText = 'margin:0 0 10px 0;font-size:13.5px;color:rgba(233,213,255,0.78);line-height:1.55;';
            p1.textContent = 'Search the web and get real result links right here — then open any of them on the live internet.';

            const quickRow = document.createElement('div');
            quickRow.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-bottom:12px;';
            [
                ['Google', 'https://www.google.com/'],
                ['Yandex', 'https://yandex.com/'],
                ['DuckDuckGo', 'https://duckduckgo.com/'],
                ['GitHub', 'https://github.com/']
            ].forEach(([label, url]) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'quick-pill';
                btn.textContent = label;
                btn.addEventListener('click', () => {
                    ddgSearchInput.value = url;
                    openLive(url, { title: label, snippet: `Opened a public website shortcut for ${label}.` });
                });
                quickRow.appendChild(btn);
            });

            const sampleRow = document.createElement('div');
            sampleRow.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;gap:8px;';
            ['black holes', 'latest technology news', 'how does wifi work'].forEach(q => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'quick-pill';
                btn.textContent = q;
                btn.addEventListener('click', () => {
                    ddgSearchInput.value = q;
                    runNebulaSearch(q);
                });
                sampleRow.appendChild(btn);
            });

            wrap.appendChild(orb);
            wrap.appendChild(h3);
            wrap.appendChild(p1);
            wrap.appendChild(quickRow);
            wrap.appendChild(sampleRow);
            ddgNativeResults.appendChild(wrap);
        }

        function openInGoogle(queryOrUrl, extra = '') {
            const q = String(queryOrUrl || '').trim();
            if (!q) return false;
            let search;
            try {
                const u = new URL(q);
                if (u.protocol === 'http:' || u.protocol === 'https:') {
                    // Search Google for this site + optional terms
                    search = 'https://www.google.com/search?q=' + encodeURIComponent('site:' + u.hostname + (extra ? ' ' + extra : '') + ' OR ' + q);
                } else {
                    search = 'https://www.google.com/search?q=' + encodeURIComponent(q + (extra ? ' ' + extra : ''));
                }
            } catch (_) {
                search = 'https://www.google.com/search?q=' + encodeURIComponent(q + (extra ? ' ' + extra : ''));
            }
            window.open(search, '_blank', 'noopener,noreferrer');
            if (ddgModeStatus) ddgModeStatus.textContent = 'CSINT · opened Google search in your browser';
            if (ddgExternalLink) ddgExternalLink.href = search;
            return true;
        }

        function addResultCard(container, title, url, snippet, query = '') {
            const el = document.createElement('div');
            el.className = 'ddg-result-card';
            const link = document.createElement('a');
            link.className = 'ddg-result-title';
            link.href = url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = title;
            link.addEventListener('click', (ev) => {
                ev.preventDefault();
                openLive(url, { title, snippet, query, source: 'CSINT search result' });
            });
            const urlDiv = document.createElement('div');
            urlDiv.className = 'ddg-result-url';
            urlDiv.textContent = url;
            el.appendChild(link);
            el.appendChild(urlDiv);
            if (snippet) {
                const snip = document.createElement('p');
                snip.className = 'ddg-result-snippet';
                snip.textContent = snippet;
                el.appendChild(snip);
            }
            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;';
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'spikey-close-btn';
            openBtn.textContent = 'Open site';
            openBtn.addEventListener('click', () => openLive(url, { title, snippet, query, source: 'CSINT search result' }));
            const googleBtn = document.createElement('button');
            googleBtn.type = 'button';
            googleBtn.className = 'spikey-close-btn';
            googleBtn.textContent = 'Open in Google';
            googleBtn.title = 'Search this URL / site on Google in a new tab';
            googleBtn.addEventListener('click', () => openInGoogle(url, title));
            const googleQueryBtn = document.createElement('button');
            googleQueryBtn.type = 'button';
            googleQueryBtn.className = 'spikey-close-btn';
            googleQueryBtn.textContent = 'Google this title';
            googleQueryBtn.addEventListener('click', () => openInGoogle(title || query || url));
            actions.appendChild(openBtn);
            actions.appendChild(googleBtn);
            actions.appendChild(googleQueryBtn);
            el.appendChild(actions);
            container.appendChild(el);
        }

        function stripHtmlTags(str) {
            const doc = new DOMParser().parseFromString(String(str || ''), 'text/html');
            return doc.body.textContent || '';
        }

        async function runNebulaSearch(rawInput) {
            showNebulaResults();
            const val = (rawInput || '').trim();
            if (!val) {
                showNebulaHome();
                return;
            }

            const looksLikeUrl = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/.*)?$/i.test(val) && !/\s/.test(val);
            if (looksLikeUrl) {
                const targetUrl = /^https?:\/\//i.test(val) ? val : `https://${val}`;
                ddgNativeResults.innerHTML = '';
                openLive(targetUrl, { title: targetUrl, source: 'Address bar' });
                addResultCard(ddgNativeResults, targetUrl, targetUrl, 'Opened in the Nebula in-app preview. Some sites may block embedding.', 'Direct URL');
                return;
            }

            const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(val)}`;
            const yandexUrl = `https://yandex.com/search/?text=${encodeURIComponent(val)}`;
            const ddgUrl = `https://duckduckgo.com/?q=${encodeURIComponent(val)}`;
            const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent(val)}`;
            ddgExternalLink.href = googleUrl;

            const hasGoogleCse = Boolean(GOOGLE_CSE_API_KEY && GOOGLE_CSE_CX);
            ddgModeStatus.textContent = `CSINT · searching “${val}”…`;
            ddgNativeResults.innerHTML = '';
            const loadingCard = document.createElement('div');
            loadingCard.className = 'ddg-result-card';
            const loadingP = document.createElement('p');
            loadingP.className = 'ddg-result-snippet';
            loadingP.textContent = `Fetching web results for “${val}”…`;
            loadingCard.appendChild(loadingP);
            ddgNativeResults.appendChild(loadingCard);

            const cards = [];
            const push = (title, url, snippet) => {
                if (!title || !url) return;
                cards.push({ title: String(title).trim(), url, snippet: (snippet || '').trim() });
            };

            let googleCseOk = false;
            if (hasGoogleCse) {
                try {
                    const cseUrl = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(GOOGLE_CSE_API_KEY)}&cx=${encodeURIComponent(GOOGLE_CSE_CX)}&q=${encodeURIComponent(val)}&num=10`;
                    const cseRes = await fetchWithTimeout(cseUrl, {}, 6500);
                    const cseData = await cseRes.json();
                    if (cseRes.ok && Array.isArray(cseData.items)) {
                        googleCseOk = true;
                        cseData.items.forEach(item => {
                            push(item.title, item.link, item.snippet || stripHtmlTags(item.htmlSnippet));
                        });
                    }
                } catch (_) {}
            }

            try {
                const [ddgJson, wikiJson] = await Promise.allSettled([
                    fetchWithTimeout(`https://api.duckduckgo.com/?q=${encodeURIComponent(val)}&format=json&no_html=1&skip_disambig=1`, {}, 6000).then(r => r.json()),
                    fetchWithTimeout(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(val)}&utf8=&format=json&origin=*`, {}, 6000).then(r => r.json())
                ]);

                if (ddgJson.status === 'fulfilled' && ddgJson.value) {
                    const data = ddgJson.value;
                    if (data.AbstractText && data.AbstractURL) {
                        push(data.Heading || val, data.AbstractURL, data.AbstractText);
                    }
                    (data.Results || []).forEach(item => {
                        if (item.FirstURL && item.Text) push(item.Text.split(' - ')[0] || item.Text, item.FirstURL, item.Text);
                    });
                    (data.RelatedTopics || []).forEach(topic => {
                        if (topic.FirstURL && topic.Text) {
                            push(topic.Text.split(' - ')[0] || topic.Text, topic.FirstURL, topic.Text);
                        } else if (Array.isArray(topic.Topics)) {
                            topic.Topics.forEach(sub => {
                                if (sub.FirstURL && sub.Text) push(sub.Text.split(' - ')[0] || sub.Text, sub.FirstURL, sub.Text);
                            });
                        }
                    });
                }

                if (wikiJson.status === 'fulfilled' && wikiJson.value?.query?.search) {
                    wikiJson.value.query.search.slice(0, 8).forEach(item => {
                        push(item.title, `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`, stripHtmlTags(item.snippet));
                    });
                }
            } catch (_) {}

            const seen = new Set();
            const unique = cards.filter(c => {
                const k = c.url.replace(/\/$/, '').toLowerCase();
                if (seen.has(k)) return false;
                seen.add(k);
                return true;
            });

            ddgNativeResults.innerHTML = '';

            const gate = document.createElement('div');
            gate.className = 'ddg-result-card';
            const gateP = document.createElement('p');
            gateP.className = 'ddg-result-snippet';
            gateP.style.marginBottom = '10px';
            gateP.textContent = `Open full search on the live internet for “${val}”:`;
            const btnRow = document.createElement('div');
            btnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;';
            [
                ['Google ↗', googleUrl],
                ['Yandex ↗', yandexUrl],
                ['DuckDuckGo ↗', ddgUrl],
                ['Bing ↗', bingUrl]
            ].forEach(([label, href]) => {
                const a = document.createElement('a');
                a.className = 'spikey-close-btn';
                a.href = href;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.style.textDecoration = 'none';
                a.textContent = label;
                a.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    // Prefer real browser tab straight to Google / engine
                    window.open(href, '_blank', 'noopener,noreferrer');
                    if (ddgExternalLink) ddgExternalLink.href = href;
                    ddgModeStatus.textContent = 'CSINT · opened ' + label.replace(' ↗','') + ' in your browser';
                    // Still gather light intel on the search engine host
                    try {
                        openLive(href, { title: label.replace(' ↗',''), snippet: `Public web search for: ${val}`, query: val, source: 'CSINT search engine' });
                    } catch (_) {}
                });
                btnRow.appendChild(a);
            });
            gate.appendChild(gateP);
            gate.appendChild(btnRow);
            ddgNativeResults.appendChild(gate);

            if (unique.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'ddg-result-card';
                const emptyP = document.createElement('p');
                emptyP.className = 'ddg-result-snippet';
                emptyP.textContent = 'No instant API hits loaded. Use Google ↗ above for full live web results.';
                empty.appendChild(emptyP);
                ddgNativeResults.appendChild(empty);
                ddgModeStatus.textContent = `CSINT · use Google ↗ for “${val}”`;
            } else {
                unique.slice(0, 25).forEach(c => addResultCard(ddgNativeResults, c.title, c.url, c.snippet, val));
                ddgModeStatus.textContent = googleCseOk
                    ? `CSINT · Google CSE · ${unique.length} results for “${val}”`
                    : `CSINT · ${unique.length} web results for “${val}”`;
            }
        }

        ddgSearchForm.addEventListener('submit', (e) => {
            e.preventDefault();
            runNebulaSearch(ddgSearchInput.value);
        });

        // ─── Spikey AI (Puter.js) & Mini Box ─────────────────────────────
        miniExpandBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openSpikeyView();
        });
        miniToggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const collapsed = miniAiBox.classList.toggle('is-collapsed');
            miniToggleBtn.textContent = collapsed ? '+' : '−';
        });
        miniAiHeader.addEventListener('click', () => {
            const collapsed = miniAiBox.classList.toggle('is-collapsed');
            miniToggleBtn.textContent = collapsed ? '+' : '−';
        });
        miniAttachBtn.addEventListener('click', () => inputFiles.click());

        clearChatBtn.addEventListener('click', () => {
            chatHistory = [];
            spikeyMessages.innerHTML = '';
            miniMessages.innerHTML = '';
            appendSyncedMessage(`Chat cleared. Active model: ${selectedModel}`, false);
            persistActiveChatSession();
        });

        // Persistent multi-session chat storage (local to this browser; no server sync).
        function loadStoredChatSessions() {
            try {
                const parsed = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) || '[]');
                return Array.isArray(parsed) ? parsed.filter(x => x && x.id && Array.isArray(x.history)).slice(0, 12) : [];
            } catch (_) { return []; }
        }
        function saveChatSessionStore() {
            try {
                const compact = chatSessions.slice(0, 12).map(session => ({
                    id: session.id, title: String(session.title || 'New Chat').slice(0, 52), model: session.model || selectedModel,
                    updatedAt: session.updatedAt || Date.now(), history: (session.history || []).slice(-30).map(m => ({ role: m.role, content: String(m.content || '').slice(0, 18000) }))
                }));
                let payload = JSON.stringify(compact);
                while (payload.length > 360000 && compact.length > 1) { compact.pop(); payload = JSON.stringify(compact); }
                localStorage.setItem(CHAT_STORAGE_KEY, payload);
            } catch (_) { /* Storage can be disabled or full; chat still works in memory. */ }
        }
        function activeChatSession() { return chatSessions.find(session => session.id === activeChatSessionId) || null; }
        function persistActiveChatSession() {
            const session = activeChatSession();
            if (!session) return;
            session.history = chatHistory.slice(-30);
            session.model = selectedModel;
            session.updatedAt = Date.now();
            const firstUser = session.history.find(m => m.role === 'user');
            if (firstUser && (!session.title || session.title === 'New Chat')) session.title = String(firstUser.content).replace(/\s+/g, ' ').slice(0, 42) || 'New Chat';
            saveChatSessionStore(); renderChatSessionOptions();
        }
        function renderChatSessionOptions() {
            if (!chatSessionSelect) return;
            chatSessionSelect.innerHTML = '';
            chatSessions.slice().sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0)).forEach(session => {
                const option = document.createElement('option'); option.value = session.id; option.textContent = session.title || 'New Chat';
                chatSessionSelect.appendChild(option);
            });
            chatSessionSelect.value = activeChatSessionId;
        }
        function renderCurrentChatSession() {
            spikeyMessages.innerHTML = ''; miniMessages.innerHTML = '';
            if (!chatHistory.length) appendSyncedMessage(`Welcome to K1ng Sp1k3y's Void! This chat is saved locally in this browser.`, false);
            else chatHistory.forEach(message => appendSyncedMessage(message.content, message.role === 'user', [], message.role === 'assistant' ? selectedModel : ''));
            spikeyMessages.scrollTop = spikeyMessages.scrollHeight; miniMessages.scrollTop = miniMessages.scrollHeight;
        }
        function createNewChatSession() {
            const session = { id: `chat_${Date.now()}_${Math.random().toString(36).slice(2,7)}`, title: 'New Chat', model: selectedModel, history: [], updatedAt: Date.now() };
            chatSessions.unshift(session); activeChatSessionId = session.id; chatHistory = [];
            renderChatSessionOptions(); renderCurrentChatSession(); saveChatSessionStore();
            return session;
        }
        function switchChatSession(id) {
            persistActiveChatSession();
            const session = chatSessions.find(item => item.id === id);
            if (!session) return;
            activeChatSessionId = id; chatHistory = session.history.slice(-30); syncModelSelection(session.model || selectedModel);
            const preset = Object.keys(modelPresets).find(key => modelPresets[key] === selectedModel); if (aiPresetSelect) aiPresetSelect.value = preset || 'reasoning';
            renderChatSessionOptions(); renderCurrentChatSession();
        }
        chatSessions = loadStoredChatSessions();
        if (chatSessions.length) {
            chatSessions.sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            activeChatSessionId = chatSessions[0].id; chatHistory = chatSessions[0].history.slice(-30);
            syncModelSelection(chatSessions[0].model || selectedModel);
        } else createNewChatSession();
        renderChatSessionOptions(); renderCurrentChatSession();
        chatSessionSelect?.addEventListener('change', () => switchChatSession(chatSessionSelect.value));
        newChatBtn?.addEventListener('click', () => createNewChatSession());
        const modelPresets = { fast: 'gpt-5.4-nano', balanced: 'gpt-5.4-nano', reasoning: 'gpt-5.4-nano', coding: 'gpt-5.4-nano', creative: 'gpt-5.4-nano', vision: 'gpt-5.4-nano' };
        const initialPreset = Object.keys(modelPresets).find(key => modelPresets[key] === selectedModel);
        if (aiPresetSelect) aiPresetSelect.value = initialPreset || 'reasoning';
        aiPresetSelect?.addEventListener('change', () => { syncModelSelection(modelPresets[aiPresetSelect.value] || fullModelSelect.value); persistActiveChatSession(); });
        fullModelSelect.addEventListener('change', () => {
            syncModelSelection(fullModelSelect.value);
            const preset = Object.keys(modelPresets).find(key => modelPresets[key] === selectedModel);
            if (aiPresetSelect) aiPresetSelect.value = preset || 'reasoning';
            persistActiveChatSession();
        });
        miniModelSelect.addEventListener('change', () => {
            const preset = Object.keys(modelPresets).find(key => modelPresets[key] === selectedModel);
            if (aiPresetSelect) aiPresetSelect.value = preset || 'reasoning';
            persistActiveChatSession();
        });
        (async () => {
            const sdk = await waitForPuter(15000);
            if (!sdk?.ai?.chat) {
                setSpikeyAiStatus('Puter.js failed to load · check network/content blocker', 'error');
                appendSyncedMessage('Spikey AI could not initialize because the Puter.js script did not become available. Check https://js.puter.com/v2/, disable any blocker for it, and reload.', false);
                return;
            }
            await loadPuterModelCatalog();
            await refreshPuterAuthState();
        })();

        // Dossier export helpers. JSON includes metadata and the exact rendered text report;
        // Markdown keeps the report readable and timestamped.
        function safeFilename(text) { return String(text || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'report'; }
        function exportDossier(toolName, reportText, format, extra = {}) {
            if (!reportText) return;
            const createdAt = new Date().toISOString();
            let content, mime, extension;
            if (format === 'json') {
                content = JSON.stringify({ schema: 'k1ng-spikey-void.dossier.v1', tool: toolName, createdAt, sourceScope: 'publicly accessible information only', report: reportText, ...extra }, null, 2);
                mime = 'application/json'; extension = 'json';
            } else {
                content = `# ${toolName} Dossier\n\n- Generated: ${createdAt}\n- Scope: Publicly accessible information only\n\n## Findings\n\n${reportText}\n`;
                if (Object.keys(extra).length) content += `\n## Structured Context\n\n\`\`\`json\n${JSON.stringify(extra, null, 2)}\n\`\`\`\n`;
                mime = 'text/markdown'; extension = 'md';
            }
            const blob = new Blob([content], { type: `${mime};charset=utf-8` });
            const url = URL.createObjectURL(blob); const a = document.createElement('a');
            a.href = url; a.download = `${safeFilename(toolName)}-${new Date().toISOString().slice(0,10)}.${extension}`;
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1200);
        }
        function sendContextToSpikeyAI(toolName, reportText) {
            if (!reportText) return;
            openSpikeyView();
            const contextPrompt = `Analyze the following ${toolName} results. Separate confirmed API-returned facts from uncertain inferences, explain limitations (including CORS, rate limits, and header spoofability), and suggest safe, privacy-respecting next steps. Do not infer a person's identity or physical location beyond what the public data supports.\n\n--- ${toolName} report ---\n${reportText}`;
            setTimeout(() => handleAiSubmission(contextPrompt), 140);
        }
        function bindDossierButtons(config) {
            const { askId, jsonId, mdId, toolName, getReport, getExtra } = config;
            const ask = document.getElementById(askId), json = document.getElementById(jsonId), md = document.getElementById(mdId);
            const refresh = () => { const ready = !!getReport(); [ask,json,md].forEach(btn => { if (btn) btn.disabled = !ready; }); };
            ask?.addEventListener('click', () => sendContextToSpikeyAI(toolName, getReport()));
            json?.addEventListener('click', () => exportDossier(toolName, getReport(), 'json', getExtra?.() || {}));
            md?.addEventListener('click', () => exportDossier(toolName, getReport(), 'md', getExtra?.() || {}));
            return refresh;
        }
        const refreshSnowflakeActions = bindDossierButtons({ askId:'askSnowflakeAiBtn', jsonId:'exportSnowflakeJsonBtn', mdId:'exportSnowflakeMdBtn', toolName:'Discord Snowflake', getReport:()=>lastDecodedSummaryText, getExtra:()=>({}) });
        const refreshEmailActions = bindDossierButtons({ askId:'askEmailAiBtn', jsonId:'exportEmailJsonBtn', mdId:'exportEmailMdBtn', toolName:'Email DNS Verification', getReport:()=>lastEmailReportText, getExtra:()=>({}) });
        const refreshTracerActions = bindDossierButtons({ askId:'askTracerAiBtn', jsonId:'exportTracerJsonBtn', mdId:'exportTracerMdBtn', toolName:'Email Header Trace', getReport:()=>lastTracerReportText, getExtra:()=>({ note:'Received headers are untrusted text and may be forged or incomplete.' }) });
        const refreshIpIntelActions = bindDossierButtons({ askId:'askIpIntelAiBtn', jsonId:'exportIpIntelJsonBtn', mdId:'exportIpIntelMdBtn', toolName:'IP Intelligence', getReport:()=>lastIpIntelReportText, getExtra:()=>({}) });
        const refreshOsintActions = bindDossierButtons({ askId:'askOsintAiBtn', jsonId:'exportOsintJsonBtn', mdId:'exportOsintMdBtn', toolName:'Public Profile OSINT', getReport:()=>lastOsintReportText, getExtra:()=>({ scope:'public profile metadata; no breach data' }) });

        function mountPivotPanel(containerId, title, pivots, note = '') {
            const container = document.getElementById(containerId); if (!container) return;
            const old = container.querySelector('.report-pivot-card'); if (old) old.remove();
            if (!pivots?.length) return;
            const card = document.createElement('div'); card.className = 'report-pivot-card';
            const heading = document.createElement('p'); heading.className = 'report-pivot-title'; heading.textContent = title; card.appendChild(heading);
            const row = document.createElement('div'); row.className = 'report-pivot-row';
            pivots.slice(0, 14).forEach(pivot => {
                const button = document.createElement('button'); button.type = 'button'; button.className = 'report-pivot-btn'; button.textContent = pivot.label;
                button.addEventListener('click', pivot.run); row.appendChild(button);
            });
            card.appendChild(row);
            if (note) { const p = document.createElement('p'); p.className='report-pivot-note'; p.textContent=note; card.appendChild(p); }
            container.appendChild(card);
        }
        function pivotToBrowser(query) {
            if (!query) return;
            openDdgWindow();
            if (ddgSearchInput) ddgSearchInput.value = query;
            setTimeout(() => runNebulaSearch(query), 80);
        }
        function publicPivotIp(ip) { return ip && !isPrivateOrReservedIp(ip) && /^[0-9a-fA-F:.]+$/.test(ip); }

        // Keyboard command palette: tools, settings and instant theme selection.
        const commandPalette = document.getElementById('commandPalette');
        const commandPaletteInput = document.getElementById('commandPaletteInput');
        const commandPaletteList = document.getElementById('commandPaletteList');
        let commandItems = [], commandSelectedIndex = 0;
        function buildCommandItems(query = '') {
            const q = String(query || '').trim().toLowerCase();
            const items = [
                ['Dashboard', 'Open the security command center', openDashboardView],
                ['Spikey AI', 'Open chat workspace', openSpikeyView],
                ['CSINT', 'Public cyber intel & web research', openDdgWindow],
                ['Snowflake', 'Decode a Discord ID', openSnowflakeView],
                ['Email Verifier', 'Check syntax and public DNS', openEmailView],
                ['Public Presence Finder', 'Search public profile indexes and published contact pages', openEmailFinderView],
                ['Email IP Tracer', 'Inspect pasted mail headers', openTracerView],
                ['IP Intel & Geo', 'Inspect a public IP or hostname', openIpIntelView],
                ['Public Profile OSINT', 'Search public profile metadata', openOsintView],
                ['Settings', 'Themes, look and camera controls', openSettingsView],
                ['Home / Void', 'Return to the black hole scene', openHomeView]
            ].map(([label, detail, run]) => ({ label, detail, run }));
            if (typeof VOID_THEMES !== 'undefined') Object.entries(VOID_THEMES).forEach(([id, theme]) => items.push({ label:`Theme: ${theme.name}`, detail:'Apply this void color theme', run:()=>applyVoidTheme(id) }));
            return items.filter(item => !q || `${item.label} ${item.detail}`.toLowerCase().includes(q));
        }
        function renderCommandPalette() {
            commandItems = buildCommandItems(commandPaletteInput.value); commandSelectedIndex = 0; commandPaletteList.innerHTML = '';
            if (!commandItems.length) { const empty = document.createElement('div'); empty.className='command-palette-hint'; empty.textContent='No matching commands or themes.'; commandPaletteList.appendChild(empty); return; }
            commandItems.forEach((item,index) => {
                const button = document.createElement('button'); button.type='button'; button.className=`command-item${index===0?' active':''}`;
                const name=document.createElement('span'); name.textContent=item.label; const detail=document.createElement('small'); detail.textContent=item.detail;
                button.append(name,detail); button.addEventListener('click',()=>{ closeCommandPalette(); item.run(); }); commandPaletteList.appendChild(button);
            });
        }
        function openCommandPalette() { commandPalette.classList.add('visible'); commandPaletteInput.value=''; renderCommandPalette(); setTimeout(()=>commandPaletteInput.focus(),30); }
        function closeCommandPalette() { commandPalette.classList.remove('visible'); }
        function moveCommandSelection(delta) {
            if (!commandItems.length) return;
            commandSelectedIndex = (commandSelectedIndex + delta + commandItems.length) % commandItems.length;
            commandPaletteList.querySelectorAll('.command-item').forEach((el,index)=>el.classList.toggle('active',index===commandSelectedIndex));
            commandPaletteList.querySelectorAll('.command-item')[commandSelectedIndex]?.scrollIntoView({block:'nearest'});
        }
        commandPaletteInput?.addEventListener('input', renderCommandPalette);
        commandPalette?.addEventListener('click', event => { if (event.target === commandPalette) closeCommandPalette(); });
        commandPaletteInput?.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); moveCommandSelection(1); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); moveCommandSelection(-1); }
            else if (event.key === 'Enter') { event.preventDefault(); commandItems[commandSelectedIndex]?.run(); closeCommandPalette(); }
            else if (event.key === 'Escape') closeCommandPalette();
        });
        window.addEventListener('keydown', event => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openCommandPalette(); }
            if (event.key === 'Escape' && commandPalette.classList.contains('visible')) closeCommandPalette();
        });

        // Report-specific public pivots are appended after each tool completes.
        const originalOsintRun = runPublicProfileOsint;
        runPublicProfileOsint = async function(forcedQuery = null) {
            publicApiClient.resetDiagnostics();
            publicApiClient.clearCache();
            updateApiHealthStatus();
            await originalOsintRun(forcedQuery);
            if (!lastOsintReportText) return;
            refreshOsintActions();
            const emails = Array.from(new Set((lastOsintReportText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])));
            const urls = Array.from(new Set((lastOsintReportText.match(/https?:\/\/[^\s)]+/g) || [])));
            const handles = Array.from(new Set((lastOsintReportText.match(/(?:^|[\s,])@([A-Za-z0-9._-]{2,40})/g) || []).map(x => x.trim().replace(/^@/,''))));
            const pivots = [];
            emails.slice(0,6).forEach(email => pivots.push({ label:`Verify ${email}`, run:()=>{ openEmailView(); document.getElementById('emailVerifyInput').value=email; runEmailVerification(); } }));
            handles.filter(h => h.toLowerCase() !== String(forcedQuery || document.getElementById('osintHandleInput')?.value || '').replace(/^@/,'').toLowerCase()).slice(0,4).forEach(handle => pivots.push({ label:`Scan @${handle}`, run:()=>{ openOsintView(); runPublicProfileOsint(handle); } }));
            urls.slice(0,4).forEach(url => { let host = url; try { host = new URL(url).hostname; } catch (_) {} pivots.push({ label:`Open ${host}`, run:()=>pivotToBrowser(url) }); });
            mountPivotPanel('osintResults','Cross-tool pivots · public profile findings',pivots,'Only click a pivot when you intend to query that public address or profile. Results are not proof of common identity.');
        };
        const originalEmailRun = runEmailVerification;
        runEmailVerification = async function() {
            await originalEmailRun();
            if (!lastEmailReportText) return;
            refreshEmailActions();
            const pivots=[];
            const hosts = Array.from(new Set((lastEmailReportText.match(/(?:\d+\s+)?[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).filter(x => !x.includes('@'))));
            const ips = Array.from(new Set(extractIpsFromString(lastEmailReportText))).filter(publicPivotIp);
            hosts.slice(0,6).forEach(host=>pivots.push({label:`Inspect ${host}`,run:()=>{openIpIntelView(); document.getElementById('ipIntelInput').value=host; runIpIntelLookup(host);}}));
            ips.slice(0,6).forEach(ip=>pivots.push({label:`Inspect ${ip}`,run:()=>{openIpIntelView(); document.getElementById('ipIntelInput').value=ip; runIpIntelLookup(ip);}}));
            mountPivotPanel('emailVerifyResults','DNS pivots · MX/A/AAAA targets',pivots,'DNS records describe public domain infrastructure; they do not verify a mailbox owner or prove deliverability.');
        };
        const originalTracerRun = runEmailIpTrace;
        runEmailIpTrace = async function() {
            await originalTracerRun();
            if (!lastTracerReportText) return;
            refreshTracerActions();
            const ips = Array.from(new Set(extractIpsFromString(lastTracerReportText))).filter(publicPivotIp);
            const pivots=ips.slice(0,10).map(ip=>({label:`IP dossier ${ip}`,run:()=>{openIpIntelView(); document.getElementById('ipIntelInput').value=ip; runIpIntelLookup(ip);}}));
            mountPivotPanel('tracerResults','Public relay IP pivots',pivots,'Mail headers can be forged or incomplete. Treat Received-chain timestamps and hop roles as unverified clues, not definitive attribution. Private/reserved addresses are not pivoted.');
        };
        const originalIpRun = runIpIntelLookup;
        runIpIntelLookup = async function(forcedTarget = null) {
            await originalIpRun(forcedTarget);
            if (!lastIpIntelReportText) return;
            refreshIpIntelActions();
            const domainMatch = lastIpIntelReportText.match(/Reverse DNS \(PTR\):\s*([^\n]+)/i);
            const domain = domainMatch?.[1]?.trim();
            const pivots = domain && domain !== '—' && domain !== 'None' ? [{label:`Search ${domain}`,run:()=>pivotToBrowser(domain)}] : [];
            mountPivotPanel('ipIntelResults','Related public hostname pivots',pivots,'Reverse-DNS names can be stale or provider-controlled; verify against independent records.');
        };
        const originalSnowflakeRun = runSnowflakeDecode;
        runSnowflakeDecode = async function() { await originalSnowflakeRun(); if (lastDecodedSummaryText) refreshSnowflakeActions(); };

        document.querySelectorAll('#spikeyOverlay .quick-pill').forEach((pill) => {
            pill.addEventListener('click', () => {
                spikeyInput.value = pill.dataset.prompt || '';
                spikeyInput.focus();
            });
        });

        function renderAttachmentPreviews() {
            attachmentPreviewBar.innerHTML = '';
            pendingAttachments.forEach((att, idx) => {
                const pill = document.createElement('div');
                pill.className = 'attach-pill';

                if (att.kind === 'image') {
                    const thumb = document.createElement('img');
                    thumb.src = att.dataUrl;
                    thumb.alt = att.name;
                    pill.appendChild(thumb);
                }

                const nameSpan = document.createElement('span');
                nameSpan.className = 'attach-pill-name';
                nameSpan.textContent = att.kind === 'image' ? att.name : `📄 ${att.name}`;
                pill.appendChild(nameSpan);

                const removeBtn = document.createElement('button');
                removeBtn.type = 'button';
                removeBtn.className = 'attach-pill-remove';
                removeBtn.title = 'Remove attachment';
                removeBtn.textContent = '×';
                removeBtn.addEventListener('click', () => {
                    pendingAttachments.splice(idx, 1);
                    renderAttachmentPreviews();
                });
                pill.appendChild(removeBtn);

                attachmentPreviewBar.appendChild(pill);
            });
        }

        function readFileAsDataURL(file) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(file);
            });
        }

        function readFileAsText(file) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(reader.error);
                reader.readAsText(file);
            });
        }

        async function processSelectedFiles(fileList) {
            const files = Array.from(fileList || []);
            for (const file of files) {
                const displayName = file.webkitRelativePath || file.name;
                const mime = file.type || '';
                const isImage = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name);
                const isText = mime.startsWith('text/') || /\.(txt|md|csv|json|log|js|ts|jsx|tsx|html|css|py|java|cpp|c|h|xml|yaml|yml|ini|sh)$/i.test(file.name);

                try {
                    if (isImage) {
                        const dataUrl = await readFileAsDataURL(file);
                        pendingAttachments.push({
                            kind: 'image',
                            name: displayName,
                            mime: mime || 'image/png',
                            size: file.size,
                            dataUrl,
                            file
                        });
                    } else if (isText) {
                        const textContent = await readFileAsText(file);
                        pendingAttachments.push({
                            kind: 'text',
                            name: displayName,
                            mime: mime || 'text/plain',
                            size: file.size,
                            content: textContent.slice(0, 24000),
                            file
                        });
                    } else {
                        pendingAttachments.push({
                            kind: 'file',
                            name: displayName,
                            mime: mime || 'application/octet-stream',
                            size: file.size,
                            file
                        });
                    }
                } catch (_) {
                    pendingAttachments.push({
                        kind: 'file',
                        name: displayName,
                        mime: mime || 'application/octet-stream',
                        size: file.size,
                        file
                    });
                }
            }
            renderAttachmentPreviews();
            if (!spikeyOverlay.classList.contains('visible') && pendingAttachments.length > 0) {
                openSpikeyView();
            }
        }

        btnUploadFiles.addEventListener('click', () => inputFiles.click());
        btnUploadFolder.addEventListener('click', () => inputFolder.click());
        btnUploadTxt.addEventListener('click', () => inputTxt.click());
        btnUploadImgs.addEventListener('click', () => inputImgs.click());

        // One-shot, user-approved screen capture. Nothing is recorded or streamed.
        btnShareScreen?.addEventListener('click', async () => {
            if (!navigator.mediaDevices?.getDisplayMedia) {
                showVoidToast('Screen capture is unavailable in this browser. Use an image upload instead.', 'error');
                return;
            }
            let stream;
            try {
                stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: false });
                const track = stream.getVideoTracks()[0];
                const settings = track?.getSettings?.() || {};
                const video = document.createElement('video');
                video.muted = true; video.playsInline = true; video.srcObject = stream;
                await video.play();
                if (video.readyState < 1) await new Promise((resolve, reject) => {
                    video.addEventListener('loadedmetadata', resolve, { once: true });
                    video.addEventListener('error', reject, { once: true });
                });
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const width = Math.min(settings.width || video.videoWidth || 1600, 1920);
                const height = Math.max(1, Math.round(width * (video.videoHeight || settings.height || 900) / (video.videoWidth || settings.width || 1600)));
                const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
                canvas.getContext('2d', { alpha: false }).drawImage(video, 0, 0, width, height);
                const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
                track?.stop();
                if (!blob) throw new Error('Could not capture the selected screen.');
                const file = new File([blob], `void-screen-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`, { type: 'image/jpeg' });
                pendingAttachments.push({ kind: 'image', name: 'Screen capture (one frame)', mime: 'image/jpeg', size: file.size, dataUrl: canvas.toDataURL('image/jpeg', 0.72), file });
                renderAttachmentPreviews();
                if (!spikeyOverlay.classList.contains('visible')) openSpikeyView();
                showVoidToast('Screen snapshot attached. Ask Spikey what to do next.', 'ok');
            } catch (error) {
                showVoidToast(error?.name === 'NotAllowedError' ? 'Screen sharing was cancelled.' : (error?.message || 'Screen capture failed.'), 'error');
            } finally { stream?.getTracks?.().forEach(track => track.stop()); }
        });

        [inputFiles, inputFolder, inputTxt, inputImgs].forEach((inp) => {
            inp.addEventListener('change', async (e) => {
                if (e.target.files && e.target.files.length > 0) {
                    await processSelectedFiles(e.target.files);
                    e.target.value = '';
                }
            });
        });

        spikeyOverlay.addEventListener('dragover', (e) => {
            e.preventDefault();
            spikeyOverlay.classList.add('drag-over');
        });
        spikeyOverlay.addEventListener('dragleave', () => {
            spikeyOverlay.classList.remove('drag-over');
        });
        spikeyOverlay.addEventListener('drop', async (e) => {
            e.preventDefault();
            spikeyOverlay.classList.remove('drag-over');
            if (e.dataTransfer && e.dataTransfer.files) {
                await processSelectedFiles(e.dataTransfer.files);
            }
        });

        function appendInlineMarkdown(parent, rawText) {
            const text = String(rawText || '');
            const tokenRx = /(https?:\/\/[^\s<]+|\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
            let cursor = 0, match;
            while ((match = tokenRx.exec(text)) !== null) {
                if (match.index > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
                const token = match[0];
                if (/^https?:\/\//i.test(token)) {
                    const a = document.createElement('a');
                    a.href = token.replace(/[),.!?]+$/, ''); a.textContent = a.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
                    parent.appendChild(a);
                } else if (token.startsWith('**')) {
                    const strong = document.createElement('strong'); strong.textContent = token.slice(2, -2); parent.appendChild(strong);
                } else if (token.startsWith('`')) {
                    const code = document.createElement('code'); code.textContent = token.slice(1, -1); parent.appendChild(code);
                } else {
                    const em = document.createElement('em'); em.textContent = token.slice(1, -1); parent.appendChild(em);
                }
                cursor = tokenRx.lastIndex;
            }
            if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
        }
        function renderMarkdownInto(container, source) {
            container.innerHTML = '';
            container.classList.add('md-body');
            const lines = String(source || '').replace(/\r/g, '').split('\n');
            let i = 0;
            while (i < lines.length) {
                const line = lines[i];
                if (!line.trim()) { i++; continue; }
                if (/^\s*```/.test(line)) {
                    const lang = line.trim().slice(3).trim(); i++;
                    const codeLines = [];
                    while (i < lines.length && !/^\s*```/.test(lines[i])) codeLines.push(lines[i++]);
                    if (i < lines.length) i++;
                    const wrap = document.createElement('div'); wrap.className = 'md-code-wrap';
                    const pre = document.createElement('pre'); const code = document.createElement('code');
                    if (lang) code.dataset.language = lang; code.textContent = codeLines.join('\n'); pre.appendChild(code); wrap.appendChild(pre); container.appendChild(wrap);
                    continue;
                }
                if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
                    const rows = [line]; i += 2;
                    while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]);
                    const wrap = document.createElement('div'); wrap.className = 'md-table-wrap';
                    const table = document.createElement('table');
                    rows.forEach((rowText, rowIndex) => {
                        const tr = document.createElement('tr');
                        rowText.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').forEach(cellText => {
                            const cell = document.createElement(rowIndex === 0 ? 'th' : 'td'); appendInlineMarkdown(cell, cellText.trim()); tr.appendChild(cell);
                        });
                        table.appendChild(tr);
                    });
                    wrap.appendChild(table); container.appendChild(wrap); continue;
                }
                const heading = line.match(/^\s*(#{1,3})\s+(.+)$/);
                if (heading) { const h = document.createElement(`h${heading[1].length}`); appendInlineMarkdown(h, heading[2]); container.appendChild(h); i++; continue; }
                const listMatch = line.match(/^\s*([-*+] |\d+[.)] )(.+)$/);
                if (listMatch) {
                    const ordered = /^\d/.test(listMatch[1]); const list = document.createElement(ordered ? 'ol' : 'ul');
                    while (i < lines.length) {
                        const m = lines[i].match(/^\s*([-*+] |\d+[.)] )(.+)$/); if (!m || /^\d/.test(m[1]) !== ordered) break;
                        const li = document.createElement('li'); appendInlineMarkdown(li, m[2]); list.appendChild(li); i++;
                    }
                    container.appendChild(list); continue;
                }
                const paraLines = [];
                while (i < lines.length && lines[i].trim() && !/^\s*```/.test(lines[i]) && !/^\s*#{1,3}\s+/.test(lines[i]) && !/^\s*([-*+] |\d+[.)] )/.test(lines[i])) paraLines.push(lines[i++]);
                const p = document.createElement('p'); appendInlineMarkdown(p, paraLines.join(' ')); container.appendChild(p);
            }
        }
        function updateBubbleText(bubble, text) {
            const textNode = bubble?.querySelector('.msg-text');
            if (textNode) renderMarkdownInto(textNode, text);
        }

        function buildBubbleElement(text, isUser, attachments = [], modelTag = '') {
            const bubble = document.createElement('div');
            bubble.className = `msg-bubble ${isUser ? 'msg-user' : 'msg-ai'}`;

            const textNode = document.createElement('div');
            textNode.className = 'msg-text';
            renderMarkdownInto(textNode, text);
            bubble.appendChild(textNode);

            if (attachments.length > 0) {
                const attachWrap = document.createElement('div');
                attachWrap.className = 'msg-attachments';
                attachments.forEach((att) => {
                    if (att.kind === 'image') {
                        const img = document.createElement('img');
                        img.src = att.dataUrl;
                        img.alt = att.name;
                        img.className = 'msg-attach-thumb';
                        attachWrap.appendChild(img);
                    } else {
                        const chip = document.createElement('span');
                        chip.className = 'msg-attach-chip';
                        chip.textContent = `📄 ${att.name}`;
                        attachWrap.appendChild(chip);
                    }
                });
                bubble.appendChild(attachWrap);
            }

            if (!isUser && modelTag) {
                const meta = document.createElement('div');
                meta.className = 'msg-meta';
                const label = document.createElement('span');
                label.textContent = modelTag;
                const copyBtn = document.createElement('button');
                copyBtn.type = 'button';
                copyBtn.className = 'msg-copy-btn';
                copyBtn.textContent = 'Copy';
                copyBtn.addEventListener('click', () => copyTextSafe(textNode.textContent, copyBtn, 'Copy'));
                meta.appendChild(label);
                meta.appendChild(copyBtn);
                bubble.appendChild(meta);
            }

            return bubble;
        }

        function appendSyncedMessage(text, isUser, attachments = [], modelTag = '') {
            const fullBubble = buildBubbleElement(text, isUser, attachments, modelTag);
            const miniBubble = buildBubbleElement(text, isUser, attachments, '');

            spikeyMessages.appendChild(fullBubble);
            spikeyMessages.scrollTop = spikeyMessages.scrollHeight;

            miniMessages.appendChild(miniBubble);
            miniMessages.scrollTop = miniMessages.scrollHeight;

            return { fullBubble, miniBubble };
        }

        let aiRequestInFlight = false;
        function extractPuterResponseText(response) {
            const contentToText = value => {
                if (typeof value === 'string') return value;
                if (Array.isArray(value)) return value.map(part => {
                    if (typeof part === 'string') return part;
                    if (part && typeof part.text === 'string') return part.text;
                    if (part && typeof part.content === 'string') return part.content;
                    return '';
                }).filter(Boolean).join('\n');
                return '';
            };
            const candidates = [response?.message?.content, response?.content, response?.text, response?.message?.text, response?.output_text, response?.choices?.[0]?.message?.content, response?.choices?.[0]?.text, response?.result?.message?.content];
            for (const candidate of candidates) { const text = contentToText(candidate); if (text) return text; }
            if (typeof response === 'string') return response;
            return '';
        }
        function formatPuterError(error) {
            if (error == null) return 'Unknown Puter/provider error.';
            if (typeof error === 'string') return error;
            if (typeof error === 'number' || typeof error === 'boolean') return String(error);
            const seen = new Set();
            const parts = [];
            const visit = (value, depth = 0) => {
                if (value == null || depth > 4) return;
                if (typeof value === 'string' || typeof value === 'number') { const t = String(value).trim(); if (t && !parts.includes(t)) parts.push(t); return; }
                if (typeof value !== 'object' || seen.has(value)) return;
                seen.add(value);
                ['msg','message','error_description','detail','reason','code','statusText','error_code'].forEach(key => {
                    if (value[key] != null) visit(value[key], depth + 1);
                });
                ['error','data','response','cause'].forEach(key => {
                    if (value[key] != null) visit(value[key], depth + 1);
                });
            };
            visit(error);
            if (!parts.length) {
                try { return JSON.stringify(error, (key, value) => ['stack','config','request'].includes(key) ? undefined : value).slice(0, 1800); }
                catch (_) { return 'Puter returned an unreadable error object.'; }
            }
            return [...new Set(parts)].join(' · ').slice(0, 1800);
        }
        function normalizePuterModelId(value) {
            const model = String(value || '').trim();
            // Migrate older saved provider-pinned selections to their neutral model ID.
            if (/^[a-z0-9_-]+:[a-z0-9_-]+\//i.test(model)) return model.slice(model.lastIndexOf('/') + 1);
            return model || 'gpt-5.4-nano';
        }
        // ── OLD simple Spikey AI (restored) ─────────────────────────────
        // Same approach as the earlier working build: call puter.ai.chat
        // directly and let Puter open login itself on first use.
        function extractReply(response) {
            if (response == null) return '';
            if (typeof response === 'string') return response;
            const pick = (v) => {
                if (typeof v === 'string' && v.trim() && v !== '[object Object]') return v;
                if (typeof v === 'number' || typeof v === 'boolean') return String(v);
                if (Array.isArray(v)) {
                    return v.map(p => {
                        if (typeof p === 'string') return p;
                        if (p && typeof p.text === 'string') return p.text;
                        if (p && typeof p.content === 'string') return p.content;
                        return '';
                    }).filter(Boolean).join('\n');
                }
                if (v && typeof v === 'object') {
                    if (typeof v.text === 'string') return v.text;
                    if (typeof v.content === 'string') return v.content;
                }
                return '';
            };
            for (const c of [
                response?.message?.content, response?.content, response?.text,
                response?.message?.text, response?.output_text,
                response?.choices?.[0]?.message?.content, response?.choices?.[0]?.text,
                response?.result?.message?.content, response?.result?.text
            ]) {
                const t = pick(c);
                if (t.trim()) return t;
            }
            return '';
        }

        function formatAiError(err) {
            if (err == null) return 'Unknown error';
            if (typeof err === 'string') return err;
            if (typeof err === 'number' || typeof err === 'boolean') return String(err);
            const parts = [];
            const seen = new Set();
            const visit = (value, depth) => {
                if (value == null || depth > 5) return;
                if (typeof value === 'string' || typeof value === 'number') {
                    const t = String(value).trim();
                    if (t && t !== '[object Object]' && !parts.includes(t)) parts.push(t);
                    return;
                }
                if (typeof value !== 'object' || seen.has(value)) return;
                seen.add(value);
                for (const key of ['message', 'msg', 'error', 'error_description', 'detail', 'reason', 'code', 'statusText', 'error_code', 'name', 'type']) {
                    if (value[key] != null) visit(value[key], depth + 1);
                }
                if (value.data != null) visit(value.data, depth + 1);
                if (value.cause != null) visit(value.cause, depth + 1);
            };
            visit(err, 0);
            if (parts.length) return parts.join(' · ');
            try { return JSON.stringify(err).slice(0, 400); } catch (_) { return 'Error object (see F12 console)'; }
        }

        async function handleAiSubmission(rawPrompt) {
            const prompt = String(rawPrompt || '').trim();
            if ((!prompt && pendingAttachments.length === 0) || aiRequestInFlight) return;
            if (location.protocol === 'file:') {
                showVoidToast('Start the Void launcher, then use Open via localhost.', 'error');
                setSpikeyAiStatus('Waiting for localhost launcher', 'error');
                return;
            }

            aiRequestInFlight = true;
            const sendButtons = [spikeyForm.querySelector('button[type="submit"]'), miniForm.querySelector('button[type="submit"]')].filter(Boolean);
            sendButtons.forEach(button => { button.disabled = true; });
            const currentAttachments = [...pendingAttachments];
            pendingAttachments = [];
            renderAttachmentPreviews();

            const activeModel = normalizePuterModelId(selectedModel || fullModelSelect?.value || 'gpt-5.4-nano');
            appendSyncedMessage(prompt || '(Uploaded attachments)', true, currentAttachments);
            spikeyInput.value = '';
            miniInput.value = '';
            const thinkingPair = appendSyncedMessage(`Connecting · ${activeModel}…`, false, [], activeModel);
            const updateBoth = message => {
                updateBubbleText(thinkingPair.fullBubble, message);
                updateBubbleText(thinkingPair.miniBubble, message);
            };

            try {
                const sdk = await waitForPuter(15000);
                if (!sdk?.ai || typeof sdk.ai.chat !== 'function') throw new Error('Puter.js did not load. Check your connection or content blocker, then reload.');

                const textFiles = currentAttachments.filter(a => a.kind === 'text');
                const binaryFiles = currentAttachments.filter(a => a.kind === 'image' || a.kind === 'file');
                let compiledPrompt = prompt || 'Please analyze the attached file(s).';
                if (textFiles.length) {
                    compiledPrompt += '\n\n--- Attached text / code ---\n' + textFiles.map(f => `[File: ${f.name}]\n${f.content || ''}`).join('\n\n');
                }

                const contentParts = [{ type: 'text', text: compiledPrompt }];
                if (binaryFiles.length) {
                    if (!sdk.fs || typeof sdk.fs.write !== 'function') throw new Error('Puter cloud file storage is unavailable. Reload Puter.js and try again.');
                    const totalBytes = binaryFiles.reduce((sum, file) => sum + Number(file.size || 0), 0);
                    if (totalBytes > 45 * 1024 * 1024 || binaryFiles.some(file => Number(file.size || 0) > 25 * 1024 * 1024)) {
                        throw new Error('Attachments are too large. Keep each file under 25 MB and the combined upload under 45 MB.');
                    }
                    updateBoth(`Uploading ${binaryFiles.length} attachment(s) to your private Puter drive…`);
                    for (let index = 0; index < binaryFiles.length; index += 1) {
                        const attachment = binaryFiles[index];
                        if (!(attachment.file instanceof File)) throw new Error(`The original file “${attachment.name}” is unavailable. Attach it again.`);
                        const safeName = String(attachment.file.name || attachment.name || 'upload.bin').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-100) || 'upload.bin';
                        const path = `spikey-ai-uploads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
                        const saved = await sdk.fs.write(path, attachment.file, { createMissingParents: true, dedupeName: true });
                        const puterPath = saved?.path || path;
                        contentParts.push({ type: 'file', puter_path: puterPath });
                        updateBoth(`Uploaded ${index + 1}/${binaryFiles.length} attachment(s)…`);
                    }
                }

                // Send actual saved turns as context; previous builds only displayed history locally.
                const previousMessages = chatHistory.slice(-18)
                    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
                    .map(m => ({ role: m.role, content: m.content.slice(-14000) }));
                const messages = [...previousMessages, { role: 'user', content: contentParts }];
                const speedControl = document.getElementById('aiServiceSpeedSelect');
                const serviceSpeed = ['standard', 'fast', 'ultrafast'].includes(speedControl?.value) ? speedControl.value : 'standard';
                const options = { model: activeModel, serviceSpeed, stream: true, fallback: true };
                setSpikeyAiStatus(`Thinking · ${activeModel}`, 'loading');
                updateBoth('Thinking…');
                const streamOrResponse = await sdk.ai.chat(messages, false, options);
                let reply = '';
                if (streamOrResponse && typeof streamOrResponse[Symbol.asyncIterator] === 'function') {
                    for await (const chunk of streamOrResponse) {
                        if (!chunk || typeof chunk !== 'object') continue;
                        if (chunk.type === 'error') throw new Error(chunk.message || chunk.code || 'The AI stream returned an error.');
                        if (chunk.type === 'text' && typeof chunk.text === 'string') {
                            reply += chunk.text;
                            // Avoid re-running the markdown renderer on every token.
                            const fullText = thinkingPair.fullBubble.querySelector('.msg-text');
                            const miniText = thinkingPair.miniBubble.querySelector('.msg-text');
                            if (fullText) fullText.textContent = reply;
                            if (miniText) miniText.textContent = reply;
                            spikeyMessages.scrollTop = spikeyMessages.scrollHeight;
                            miniMessages.scrollTop = miniMessages.scrollHeight;
                        }
                    }
                } else {
                    reply = extractReply(streamOrResponse);
                }
                reply = String(reply || '').trim();
                if (!reply) throw new Error('The selected model returned an empty response. Try another model.');
                updateBoth(reply);
                chatHistory.push({ role: 'user', content: compiledPrompt });
                chatHistory.push({ role: 'assistant', content: reply });
                if (chatHistory.length > 30) chatHistory = chatHistory.slice(-30);
                persistActiveChatSession();
                setSpikeyAiStatus(`Ready · ${activeModel} · ${serviceSpeed}`, 'ready');
            } catch (err) {
                console.error('Spikey AI error:', err);
                const detail = formatAiError(err);
                const low = detail.toLowerCase();
                let errMsg;
                if (/unsupported_origin|file:\/\//i.test(low)) {
                    errMsg = 'Puter cannot authenticate this file origin. Start the Void launcher and open the localhost page.';
                } else if (/auth|sign.?in|login|permission|cancel|closed|popup|not_signed/i.test(low)) {
                    errMsg = `Puter sign-in was not completed. Allow the sign-in popup and retry once.\n\n${detail}`;
                } else if (/model.*not found|unknown model|unsupported model/i.test(low)) {
                    errMsg = `That model is temporarily unavailable. Refresh the model list or choose another model.\n\n${detail}`;
                } else {
                    errMsg = `Spikey AI (${activeModel}) error:\n${detail}`;
                }
                updateBoth(errMsg);
                setSpikeyAiStatus('AI request failed', 'error');
            } finally {
                aiRequestInFlight = false;
                sendButtons.forEach(button => { button.disabled = false; });
                spikeyMessages.scrollTop = spikeyMessages.scrollHeight;
                miniMessages.scrollTop = miniMessages.scrollHeight;
            }
        }

        spikeyForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await handleAiSubmission(spikeyInput.value);
        });

        miniForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            await handleAiSubmission(miniInput.value);
        });

        // ── Dashboard page: unified view over existing Void reports ──────
        const navDashboardBtn = document.getElementById('navDashboardBtn');
        const dashboardOverlay = document.getElementById('dashboardOverlay');
        const dashboardHistoryKey = 'k1ng-spikey-void-dashboard-history-v1';
        const dashboardState = { domain: '', dns: null, audit: null, cves: null, updatedAt: 0 };
        let dashboardHistory = [];
        try {
            const saved = JSON.parse(localStorage.getItem(dashboardHistoryKey) || '[]');
            if (Array.isArray(saved)) {
                dashboardHistory = saved.filter(item => item && typeof item === 'object' &&
                    typeof item.type === 'string' && typeof item.title === 'string' &&
                    Number.isFinite(Number(item.createdAt))).slice(0, 30).map(item => ({
                        id: String(item.id || ''), type: item.type.slice(0, 24),
                        title: item.title.slice(0, 100), summary: String(item.summary || '').slice(0, 220),
                        createdAt: Number(item.createdAt), report: typeof item.report === 'string' ? item.report.slice(0, 20000) : '',
                        lookupStatus: typeof item.lookupStatus === 'string' ? item.lookupStatus.slice(0, 32) : '',
                        dnsData: item.dnsData && typeof item.dnsData === 'object' ? item.dnsData : null,
                        auditData: item.auditData && typeof item.auditData === 'object' ? item.auditData : null
                    }));
            }
        } catch (_) { dashboardHistory = []; }

        const baseSetActiveNav = setActiveNav;
        setActiveNav = function(activeBtn) {
            baseSetActiveNav(activeBtn);
            if (navDashboardBtn) navDashboardBtn.classList.toggle('active', activeBtn === navDashboardBtn);
        };
        const baseHideAllHubOverlays = hideAllHubOverlays;
        hideAllHubOverlays = function() {
            baseHideAllHubOverlays();
            dashboardOverlay?.classList.remove('visible');
        };

        function openDashboardView() {
            forceCloseSidebar();
            setActiveNav(navDashboardBtn);
            hideAllHubOverlays();
            dashboardOverlay?.classList.add('visible');
            miniAiBox.classList.remove('is-hidden');
            refreshSecurityDashboard();
        }
        navDashboardBtn?.addEventListener('click', openDashboardView);
        document.getElementById('dashCloseBtn')?.addEventListener('click', openHomeView);
        document.getElementById('dashRefreshBtn')?.addEventListener('click', refreshSecurityDashboard);
        document.getElementById('dashOpenSpikeyBtn')?.addEventListener('click', openSpikeyView);

        function dashboardSaveHistory(type, title, summary, extra = {}) {
            const safeExtra = { ...extra };
            if (safeExtra.report != null) safeExtra.report = String(safeExtra.report).slice(0, 20000);
            const item = { id: `inv_${Date.now()}_${Math.random().toString(36).slice(2,6)}`, type, title: String(title || type).slice(0,100), summary: String(summary || '').slice(0,220), createdAt: Date.now(), ...safeExtra };
            dashboardHistory.unshift(item);
            dashboardHistory = dashboardHistory.slice(0,30);
            try { localStorage.setItem(dashboardHistoryKey, JSON.stringify(dashboardHistory)); } catch (_) {}
            renderDashboardHistory();
            updateDashboardMetrics();
            return item;
        }
        function dashboardEsc(value) {
            return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
        }
        function dashboardDomainValue() {
            const raw = document.getElementById('dashDomainInput')?.value.trim() || '';
            if (!raw) throw new Error('Enter a domain first.');
            let host = raw;
            try { host = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).hostname; } catch (_) {}
            host = host.toLowerCase().replace(/\.$/, '');
            if (host.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) throw new Error('Enter a valid public domain name, such as example.com.');
            return host;
        }
        function dashboardRecords(response, type) {
            return (response?.Answer || []).filter(row => row.type === type).map(row => String(row.data || '').replace(/^"|"$/g, ''));
        }
        function dashboardSetOutput(id, message) {
            const el = document.getElementById(id); if (el) el.textContent = message;
        }
        function renderDashboardMap() {
            const dns = dashboardState.dns;
            const domain = dashboardState.domain;
            const setNode = (id, title, detail) => {
                const el = document.getElementById(id); if (!el) return;
                el.replaceChildren();
                const name = document.createTextNode(title); const small = document.createElement('small'); small.textContent = detail;
                el.append(name, small);
            };
            setNode('dashMapDomain', domain || 'Target domain', domain ? 'Selected target' : 'No domain selected');
            const dnsCount = dns ? (dns.a.length + dns.aaaa.length + dns.ns.length + dns.caa.length) : 0;
            const dnsDetail = !dns ? 'Waiting for lookup' : dns.queryFailures ? `${dnsCount} returned · ${dns.queryFailures} queries failed` : `${dnsCount} records returned`;
            setNode('dashMapDns', 'Public DNS', dnsDetail);
            setNode('dashMapMail', 'Mail routing', dns ? `${dns.mx.length} MX records · SPF ${dns.spf ? 'present' : 'not found'}` : 'MX not checked');
            setNode('dashMapAddress', 'Address records', dns ? `A ${dns.a.length} · AAAA ${dns.aaaa.length}` : 'A / AAAA pending');
            setNode('dashMapAuthority', 'Name servers', dns ? `${dns.ns.length} NS records` : 'NS pending');
            const ip = dns && (dns.a?.[0] || dns.aaaa?.[0]);
            const ipBtn = document.getElementById('dashMapIpIntelBtn');
            if (ipBtn) { ipBtn.disabled = !ip; ipBtn.dataset.ip = ip || ''; }
            const domainIpBtn = document.getElementById('dashDomainIpIntelBtn');
            if (domainIpBtn) { domainIpBtn.disabled = !ip; domainIpBtn.dataset.ip = ip || ''; }
            const domainExportBtn = document.getElementById('dashDomainExportBtn');
            if (domainExportBtn) domainExportBtn.disabled = !dns?.report;
        }
        function getDashboardCurrentReports() {
            const reports = [];
            if (dashboardState.dns?.report) reports.push({ tool: 'Domain Intelligence', report: dashboardState.dns.report });
            if (dashboardState.audit?.report) reports.push({ tool: 'Passive Security Audit', report: dashboardState.audit.report });
            if (dashboardState.cves?.report) reports.push({ tool: 'Vulnerability Intelligence', report: dashboardState.cves.report });
            if (lastOsintReportText) reports.push({ tool: 'Public Profile OSINT', report: lastOsintReportText });
            if (lastEmailReportText) reports.push({ tool: 'Email DNS Verification', report: lastEmailReportText });
            if (lastTracerReportText) reports.push({ tool: 'Email IP Trace', report: lastTracerReportText });
            if (lastIpIntelReportText) reports.push({ tool: 'IP Intelligence', report: lastIpIntelReportText });
            if (lastDecodedSummaryText) reports.push({ tool: 'Discord Snowflake', report: lastDecodedSummaryText });
            return reports;
        }
        function getDashboardAllReports() {
            const reports = getDashboardCurrentReports();
            const seen = new Set(reports.map(item => `${item.tool}|${item.report}`));
            const labels = { domain:'Domain Intelligence', audit:'Passive Security Audit', cve:'Vulnerability Intelligence' };
            dashboardHistory.forEach(item => {
                if (!item.report) return;
                const tool = labels[item.type] || 'Saved Investigation';
                const key = `${tool}|${item.report}`;
                if (!seen.has(key)) { reports.push({ tool, report:item.report }); seen.add(key); }
            });
            return reports;
        }
        function updateDashboardMetrics() {
            const reports = getDashboardAllReports();
            const domains = new Set(dashboardHistory.filter(x => x.type === 'domain').map(x => x.title));
            const audits = dashboardHistory.filter(x => x.type === 'audit').length;
            const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = String(value); };
            set('dashMetricInvestigations', dashboardHistory.length);
            set('dashMetricReports', reports.length);
            set('dashMetricDomains', domains.size);
            set('dashMetricAudits', audits);
            set('dashNetReports', reports.length);
            set('dashNetDomains', domains.size);
            set('dashNetAudits', audits);
            const reportStatus = document.getElementById('dashReportStatus');
            if (reportStatus) reportStatus.textContent = reports.length ? reports.map(r => `${r.tool}: ${r.report.split('\n')[0].slice(0,110)}`).join('\n') : 'No reports are available yet. Run a dashboard lookup or one of the Void tools to collect results.';
        }
        function renderDashboardHistory() {
            const list = document.getElementById('dashHistoryList'); if (!list) return;
            list.innerHTML = '';
            if (!dashboardHistory.length) { const empty = document.createElement('div'); empty.className='dashboard-empty'; empty.textContent='No investigations saved yet.'; list.appendChild(empty); return; }
            dashboardHistory.slice(0,8).forEach(item => {
                const row = document.createElement('div'); row.className='dashboard-history-item';
                const icon = document.createElement('span'); icon.className='dashboard-history-icon'; icon.textContent = item.type === 'domain' ? '🌐' : item.type === 'audit' ? '🛡️' : item.type === 'cve' ? '🧬' : '📄';
                const copy = document.createElement('div'); copy.className='dashboard-history-copy';
                const title = document.createElement('b'); title.textContent = item.title;
                const detail = document.createElement('small'); detail.textContent = `${new Date(item.createdAt).toLocaleString()} · ${item.summary || item.type}`;
                copy.append(title, detail); row.append(icon, copy);
                if (item.report) {
                    const view = document.createElement('button'); view.type='button'; view.className='dashboard-btn'; view.textContent='View';
                    view.setAttribute('aria-label', `View saved ${item.type} report for ${item.title}`);
                    view.addEventListener('click', () => {
                        const outputId = item.type === 'domain' ? 'dashDomainOutput' : item.type === 'audit' ? 'dashAuditSummary' : item.type === 'cve' ? 'dashCveOutput' : 'dashReportStatus';
                        dashboardSetOutput(outputId, item.report);
                        const reportStatus = document.getElementById('dashReportStatus');
                        if (reportStatus) reportStatus.textContent = `${item.type.toUpperCase()} · ${item.title}\n\n${item.report}`;
                    });
                    row.appendChild(view);
                }
                list.appendChild(row);
            });
        }
        async function refreshSecurityDashboard() {
            const status = document.getElementById('dashNetworkStatus');
            const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
            const type = conn ? [conn.effectiveType, conn.downlink ? `${conn.downlink} Mbps` : ''].filter(Boolean).join(' · ') : 'Browser data unavailable';
            const typeEl = document.getElementById('dashNetworkType'); if (typeEl) typeEl.textContent = type;
            if (!navigator.onLine) {
                if (status) { status.textContent = 'Offline'; status.className = 'dashboard-tag warn'; }
                dashboardSetOutput('dashLiveLabel', 'Browser reports offline');
            } else {
                if (status) { status.textContent = 'Checking'; status.className = 'dashboard-tag'; }
                dashboardSetOutput('dashLiveLabel', 'Testing public DNS connectivity…');
                try {
                    const probe = await queryCloudflareDns('example.com', 'A');
                    if (!Array.isArray(probe?.Answer) || !probe.Answer.some(row => row.type === 1)) throw new Error('DNS resolver returned no A answer');
                    if (status) { status.textContent = 'Internet reachable'; status.className = 'dashboard-tag ok'; }
                    dashboardSetOutput('dashLiveLabel', 'Internet reachable · public DNS responded');
                } catch (err) {
                    if (status) { status.textContent = 'Unverified'; status.className = 'dashboard-tag warn'; }
                    dashboardSetOutput('dashLiveLabel', 'Browser online · connectivity probe blocked');
                }
            }
            const updated = new Date();
            dashboardSetOutput('dashNetworkUpdated', updated.toLocaleTimeString());
            dashboardState.updatedAt = updated.getTime();
            renderDashboardHistory(); renderDashboardMap(); updateDashboardMetrics();
        }
        async function fetchCertificateTransparency(domain) {
            // Public Certificate Transparency logs via crt.sh (JSON). Fully passive OSINT/CSINT.
            const url = `https://crt.sh/?q=%25.${encodeURIComponent(domain)}&output=json`;
            try {
                const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 9000);
                if (!res.ok) throw new Error(`crt.sh HTTP ${res.status}`);
                const data = await res.json();
                if (!Array.isArray(data)) return [];
                const names = new Set();
                data.forEach(row => {
                    const raw = String(row.name_value || row.common_name || '');
                    raw.split(/[\n,]/).forEach(part => {
                        let host = part.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
                        if (!host || host.includes(' ') || host.startsWith('.')) return;
                        if (host === domain || host.endsWith('.' + domain)) names.add(host);
                    });
                });
                return [...names].sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, 80);
            } catch (err) {
                console.debug('CT lookup failed:', err);
                return [];
            }
        }
        async function runDashboardDomainLookup() {
            let domain;
            try { domain = dashboardDomainValue(); } catch (err) { dashboardSetOutput('dashDomainOutput', err.message); return; }
            if (dashboardState.domain !== domain) { dashboardState.domain = domain; dashboardState.dns = null; renderDashboardMap(); }
            const btn = document.getElementById('dashInspectDomainBtn');
            if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
            dashboardSetOutput('dashDomainOutput', `Querying public DNS + Certificate Transparency for ${domain}…`);
            try {
                const selectors = ['default','google','selector1','selector2','k1','s1','s2'];
                const [aRes, aaaaRes, mxRes, nsRes, caaRes, txtRes, dmarcRes, ctNames, ...dkimRes] = await Promise.all([
                    queryCloudflareDns(domain,'A').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    queryCloudflareDns(domain,'AAAA').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    queryCloudflareDns(domain,'MX').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    queryCloudflareDns(domain,'NS').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    queryCloudflareDns(domain,'CAA').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    queryCloudflareDns(domain,'TXT').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    queryCloudflareDns(`_dmarc.${domain}`,'TXT').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})),
                    fetchCertificateTransparency(domain),
                    ...selectors.map(s => queryCloudflareDns(`${s}._domainkey.${domain}`,'TXT').then(v => ({status:'fulfilled', value:v})).catch(e => ({status:'rejected', reason:e})))
                ]);
                const get = (result,type) => result.status === 'fulfilled' ? dashboardRecords(result.value,type) : [];
                const txt = get(txtRes,16);
                const dmarcTxt = get(dmarcRes,16);
                const dkim = dkimRes.flatMap((r,i) => get(r,16).map(v => `${selectors[i]}: ${v}`));
                const dns = {
                    a:get(aRes,1), aaaa:get(aaaaRes,28), mx:get(mxRes,15), ns:get(nsRes,2), caa:get(caaRes,257), txt,
                    spf:txt.find(v => /v=spf1/i.test(v)) || '', dmarc:dmarcTxt.find(v => /v=DMARC1/i.test(v)) || '', dkim,
                    subdomains: Array.isArray(ctNames) ? ctNames : []
                };
                const queryResults = [
                    ['A',aRes], ['AAAA',aaaaRes], ['MX',mxRes], ['NS',nsRes], ['CAA',caaRes], ['TXT',txtRes], ['DMARC',dmarcRes],
                    ...dkimRes.map((result,index) => [`DKIM ${selectors[index]}`,result])
                ];
                const failedQueries = queryResults.filter(([,result]) => result.status === 'rejected' || (result.status === 'fulfilled' && result.value?.Status !== 0)).map(([label]) => label);
                const failures = failedQueries.length;
                dns.queryFailures = failures;
                const lines = [
                    `Domain: ${domain}`,
                    `A: ${dns.a.join(', ') || 'none returned'}`,
                    `AAAA: ${dns.aaaa.join(', ') || 'none returned'}`,
                    `MX: ${dns.mx.join(', ') || 'none returned'}`,
                    `NS: ${dns.ns.join(', ') || 'none returned'}`,
                    `CAA: ${dns.caa.join(', ') || 'none returned'}`,
                    `SPF: ${dns.spf || 'not found'}`,
                    `DMARC: ${dns.dmarc || 'not found'}`,
                    `DKIM selectors: ${dns.dkim.length ? dns.dkim.join(' | ') : 'no common selector found'}`,
                    `Certificate Transparency subdomains: ${dns.subdomains.length ? dns.subdomains.length + ' unique name(s)' : 'none returned (or CT blocked)'}`,
                    dns.subdomains.length ? `CT names (sample): ${dns.subdomains.slice(0, 25).join(', ')}${dns.subdomains.length > 25 ? ' …' : ''}` : '',
                    `Queries blocked/failed: ${failures}${failures ? ` (${failedQueries.join(', ')})` : ''}`,
                    'Note: CT names come from public certificate logs (crt.sh). Presence of a name does not prove the host is currently live.'
                ].filter(Boolean);
                dns.report = lines.join('\n');
                dashboardState.domain = domain; dashboardState.dns = dns;
                // Richer visual output with subdomain chips
                const out = document.getElementById('dashDomainOutput');
                if (out) {
                    out.textContent = '';
                    const pre = document.createElement('div');
                    pre.style.whiteSpace = 'pre-wrap';
                    pre.textContent = dns.report;
                    out.appendChild(pre);
                    if (dns.subdomains.length) {
                        const list = document.createElement('div');
                        list.className = 'ct-subdomain-list';
                        dns.subdomains.slice(0, 40).forEach(name => {
                            const chip = document.createElement('span');
                            chip.className = 'ct-chip';
                            chip.title = name;
                            chip.textContent = name;
                            list.appendChild(chip);
                        });
                        out.appendChild(list);
                    }
                }
                dashboardSaveHistory('domain', domain, `${dns.a.length + dns.aaaa.length} address · ${dns.mx.length} MX · ${dns.subdomains.length} CT names`, {
                    report:dns.report,
                    dnsData:{ a:dns.a, aaaa:dns.aaaa, mx:dns.mx, ns:dns.ns, caa:dns.caa, txt:dns.txt, spf:dns.spf, dmarc:dns.dmarc, dkim:dns.dkim, subdomains:dns.subdomains }
                });
                renderDashboardMap(); updateDashboardMetrics();
                showVoidToast(`Domain intel ready · ${dns.subdomains.length} CT names`, 'ok');
            } catch (err) {
                dashboardSetOutput('dashDomainOutput', `Lookup failed: ${err?.message || err}`);
                showVoidToast('Domain lookup failed', 'error');
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = 'Inspect'; }
            }
        }
        document.getElementById('dashInspectDomainBtn')?.addEventListener('click', runDashboardDomainLookup);
        document.getElementById('dashDomainInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') runDashboardDomainLookup(); });
        function openDashboardIpIntel(target) {
            if (!target) return;
            openIpIntelView();
            const input = document.getElementById('ipIntelInput');
            if (input) input.value = target;
            runIpIntelLookup(target);
        }
        document.getElementById('dashDomainIpIntelBtn')?.addEventListener('click', e => openDashboardIpIntel(e.currentTarget.dataset.ip));
        document.getElementById('dashMapIpIntelBtn')?.addEventListener('click', e => openDashboardIpIntel(e.currentTarget.dataset.ip));
        document.getElementById('dashDomainExportBtn')?.addEventListener('click', () => {
            if (dashboardState.dns?.report) exportDossier('Domain Intelligence', dashboardState.dns.report, 'json', { domain: dashboardState.domain, records: dashboardState.dns });
        });

        async function runDashboardPassiveAudit() {
            let domain;
            try { domain = dashboardDomainValue(); } catch (err) { dashboardSetOutput('dashAuditSummary', err.message); return; }
            if (dashboardState.domain !== domain) { dashboardState.domain = domain; dashboardState.dns = null; renderDashboardMap(); }
            const btn = document.getElementById('dashRunAuditBtn');
            const badge = document.getElementById('dashAuditBadge');
            if (btn) { btn.disabled = true; btn.textContent = 'Auditing…'; }
            if (badge) { badge.textContent='Running'; badge.className='dashboard-tag warn'; }
            try {
                const findings = [`Target: ${domain}`, 'Scope: passive public DNS and browser-permitted HTTPS checks only'];
                const checks = [];
                const [txtRes, dmRes, caaRes] = await Promise.allSettled([
                    queryCloudflareDns(domain,'TXT'), queryCloudflareDns(`_dmarc.${domain}`,'TXT'), queryCloudflareDns(domain,'CAA')
                ]);
                const dnsCheck = (result, name, finder, absentText) => {
                    if (result.status !== 'fulfilled') return { name, ok:null, detail:`DNS lookup could not be verified: ${result.reason?.message || String(result.reason || 'request failed')}` };
                    if (result.value?.Status !== 0) return { name, ok:null, detail:`DNS resolver returned status ${result.value?.Status ?? 'unknown'}; record presence cannot be determined.` };
                    const records = dashboardRecords(result.value, name === 'CAA' ? 257 : 16);
                    const found = finder(records);
                    if (name === 'CAA' && !found) return { name, ok:null, detail:'No CAA record was returned. CAA is optional; review whether restricting certificate authorities fits this domain.' };
                    return { name, ok:!!found, detail:found || absentText };
                };
                checks.push(dnsCheck(txtRes, 'SPF', rows => rows.find(v => /v=spf1/i.test(v)), 'No SPF TXT record was found.'));
                checks.push(dnsCheck(dmRes, 'DMARC', rows => rows.find(v => /v=DMARC1/i.test(v)), 'No DMARC TXT record was found.'));
                checks.push(dnsCheck(caaRes, 'CAA', rows => rows.join('; '), 'No CAA record was returned.'));

                try {
                    const response = await fetchWithTimeout(`https://${domain}/`, { method:'HEAD', mode:'cors', redirect:'follow' }, 5500);
                    const headerNames = ['strict-transport-security','content-security-policy','x-content-type-options','x-frame-options','referrer-policy','permissions-policy'];
                    const present = headerNames.filter(name => response.headers.get(name));
                    const missing = headerNames.filter(name => !response.headers.get(name));
                    if (response.status >= 400) {
                        checks.push({ name:'Browser-visible headers', ok:null, detail:`The site returned HTTP ${response.status}; header coverage is not treated as a reliable audit result.` });
                    } else {
                        const detail = `HTTPS endpoint responded (${response.status}). Visible headers: ${present.join(', ') || 'none of the checked headers'}. Missing among checked headers: ${missing.join(', ') || 'none'}.`;
                        checks.push({ name:'Browser-visible headers', ok:missing.length===0, detail });
                    }
                } catch (err) {
                    checks.push({ name:'Browser-visible headers', ok:null, detail:`Could not inspect response headers: ${err?.message || err}. CORS or server policy may block browser access; this is not proof headers are absent.` });
                }
                const problems = checks.filter(c => c.ok === false).length;
                const uncertain = checks.filter(c => c.ok === null).length;
                const statusText = problems ? 'Review recommended' : uncertain ? 'Partial check' : 'No issues detected in checked items';
                findings.push(...checks.map(c => `${c.name}: ${c.ok === true ? 'Present / passed' : c.ok === false ? 'Review' : 'Not verified'} — ${c.detail}`));
                findings.push('Limitations: this browser check does not assess cipher suites, certificate chains, authenticated routes, server-side configuration, or exploitability. Browser-visible HTTP headers may be limited by CORS.');
                const report = findings.join('\n');
                dashboardState.audit = { domain, checks, status:statusText, report, createdAt:Date.now() };
                dashboardSetOutput('dashAuditSummary', report);
                if (badge) { badge.textContent=statusText; badge.className=`dashboard-tag ${problems || uncertain ? 'warn' : 'ok'}`; }
                dashboardSaveHistory('audit', domain, statusText, { report, auditData:{ checks, status:statusText } });
                updateDashboardMetrics();
            } catch (err) {
                const report = `Target: ${domain}\nAudit could not complete: ${err?.message || String(err)}\nNo security conclusion can be drawn from this failed run.`;
                dashboardState.audit = { domain, checks:[], status:'Audit failed', report, createdAt:Date.now() };
                dashboardSaveHistory('audit', domain, 'Audit failed', { report, auditData:{ checks:[], status:'Audit failed' } });
                dashboardSetOutput('dashAuditSummary', report);
                if (badge) { badge.textContent='Audit failed'; badge.className='dashboard-tag warn'; }
            } finally {
                if (btn) { btn.disabled=false; btn.textContent='Run passive audit'; }
                updateDashboardMetrics();
            }
        }
        document.getElementById('dashRunAuditBtn')?.addEventListener('click', runDashboardPassiveAudit);

        async function runDashboardCveSearch() {
            const input = document.getElementById('dashCveInput');
            const query = input?.value.trim();
            if (!query) { dashboardSetOutput('dashCveOutput','Enter a CVE ID or software keyword.'); return; }
            const btn = document.getElementById('dashCveSearchBtn');
            if (btn) { btn.disabled=true; btn.textContent='Searching…'; }
            dashboardSetOutput('dashCveOutput','Querying the NIST National Vulnerability Database…');
            try {
                const params = /^CVE-\d{4}-\d{4,}$/i.test(query) ? `cveId=${encodeURIComponent(query.toUpperCase())}` : `keywordSearch=${encodeURIComponent(query)}`;
                const response = await fetchWithTimeout(`https://services.nvd.nist.gov/rest/json/cves/2.0?${params}&resultsPerPage=${typeof voidLookup !== 'undefined' ? voidLookup.cveLimit : 8}`, { headers:{ Accept:'application/json' } }, 8000);
                if (!response.ok) throw new Error(`NVD responded with HTTP ${response.status}`);
                const data = await response.json();
                const records = (data.vulnerabilities || []).map(item => item.cve).filter(Boolean);
                const reportLines = [`NVD query: ${query}`, `Results returned: ${records.length}`];
                const display = [];
                records.forEach(cve => {
                    const desc = (cve.descriptions || []).find(d => d.lang === 'en')?.value || 'No English description returned.';
                    const metric = cve.metrics?.cvssMetricV31?.[0]?.cvssData || cve.metrics?.cvssMetricV30?.[0]?.cvssData || cve.metrics?.cvssMetricV2?.[0]?.cvssData;
                    const score = metric?.baseScore != null ? `CVSS ${metric.baseScore} (${metric.baseSeverity || 'score'})` : 'CVSS not provided';
                    reportLines.push(`${cve.id} — ${score}\n${desc}`);
                    display.push(`${cve.id} · ${score}\n${desc.slice(0,260)}\nhttps://nvd.nist.gov/vuln/detail/${cve.id}`);
                });
                if (!records.length) reportLines.push('No matching CVE records were returned.');
                const report = reportLines.join('\n\n');
                dashboardState.cves = { query, records, report, createdAt:Date.now() };
                dashboardSetOutput('dashCveOutput', display.length ? display.join('\n\n──────────\n\n') : 'No matching CVE records were returned.');
                dashboardSaveHistory('cve', query, `${records.length} NVD record(s) returned`, { report });
            } catch (err) {
                dashboardSetOutput('dashCveOutput', `NVD lookup unavailable: ${err?.message || err}. You can search the official database in CSINT.`);
                const report = `NVD query: ${query}\nLookup unavailable: ${err?.message || err}\nNo vulnerability conclusion can be drawn from this failed request.`;
                dashboardState.cves = { query, records:[], report, createdAt:Date.now(), lookupStatus:'unavailable' };
                dashboardSaveHistory('cve', query, 'Lookup unavailable', { report, lookupStatus:'unavailable' });
            } finally {
                if (btn) { btn.disabled=false; btn.textContent='Search'; }
                updateDashboardMetrics();
            }
        }
        document.getElementById('dashCveSearchBtn')?.addEventListener('click', runDashboardCveSearch);
        document.getElementById('dashCveInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') runDashboardCveSearch(); });

        function buildDashboardContext() {
            const reports = getDashboardAllReports();
            return `Review this K1ng Sp1k3y's Void security dashboard. Separate directly returned facts from assumptions, state browser/API/CORS limitations, avoid claiming that a CVE match proves an asset is vulnerable, and give defensive remediation priorities.\n\n${reports.map(item => `## ${item.tool}\n${item.report}`).join('\n\n') || 'No tool reports have been collected yet.'}\n\nSaved investigations: ${dashboardHistory.length}. This workspace performs passive/public checks only.`;
        }
        document.getElementById('dashAskSpikeyBtn')?.addEventListener('click', () => sendContextToSpikeyAI('Void Security Dashboard', buildDashboardContext()));
        document.getElementById('dashClearHistoryBtn')?.addEventListener('click', () => {
            if (!confirm('Clear saved Dashboard investigation history from this browser?')) return;
            dashboardHistory = [];
            try { localStorage.removeItem(dashboardHistoryKey); } catch (_) {}
            renderDashboardHistory(); updateDashboardMetrics();
        });
        document.getElementById('dashExportJsonBtn')?.addEventListener('click', () => {
            const reports = getDashboardAllReports();
            const report = reports.map(item => `## ${item.tool}\n${item.report}`).join('\n\n') || 'No findings collected.';
            exportDossier('Void Security Dashboard', report, 'json', { history:dashboardHistory, domain:dashboardState.domain, audit:dashboardState.audit, cveQuery:dashboardState.cves?.query || null });
        });
        document.getElementById('dashExportMdBtn')?.addEventListener('click', () => {
            const reports = getDashboardAllReports();
            const report = reports.map(item => `## ${item.tool}\n\n${item.report}`).join('\n\n') || 'No findings collected.';
            exportDossier('Void Security Dashboard', report, 'md', { savedInvestigations:dashboardHistory.length, domain:dashboardState.domain || 'not selected' });
        });
        function restoreDashboardSavedState() {
            const latest = type => dashboardHistory.find(item => item.type === type && item.report);
            const domainItem = latest('domain');
            if (domainItem?.dnsData && Array.isArray(domainItem.dnsData.a) && Array.isArray(domainItem.dnsData.aaaa)) {
                const storedDns = domainItem.dnsData;
                dashboardState.domain = domainItem.title;
                dashboardState.dns = {
                    a:storedDns.a.map(String), aaaa:storedDns.aaaa.map(String),
                    mx:Array.isArray(storedDns.mx) ? storedDns.mx.map(String) : [],
                    ns:Array.isArray(storedDns.ns) ? storedDns.ns.map(String) : [],
                    caa:Array.isArray(storedDns.caa) ? storedDns.caa.map(String) : [],
                    txt:Array.isArray(storedDns.txt) ? storedDns.txt.map(String) : [],
                    spf:String(storedDns.spf || ''), dmarc:String(storedDns.dmarc || ''),
                    dkim:Array.isArray(storedDns.dkim) ? storedDns.dkim.map(String) : [],
                    queryFailures:Number(storedDns.queryFailures || 0), report:domainItem.report
                };
                const input = document.getElementById('dashDomainInput'); if (input) input.value = domainItem.title;
                dashboardSetOutput('dashDomainOutput', domainItem.report);
            }
            const auditItem = latest('audit');
            if (auditItem) {
                if (!domainItem || Number(auditItem.createdAt) > Number(domainItem.createdAt)) {
                    dashboardState.domain = auditItem.title;
                    if (domainItem?.title !== auditItem.title) dashboardState.dns = null;
                    const domainInput = document.getElementById('dashDomainInput'); if (domainInput) domainInput.value = auditItem.title;
                }
                dashboardState.audit = { domain:auditItem.title, report:auditItem.report, status:auditItem.auditData?.status || auditItem.summary, checks:auditItem.auditData?.checks || [], createdAt:auditItem.createdAt };
                dashboardSetOutput('dashAuditSummary', auditItem.report);
                const badge = document.getElementById('dashAuditBadge');
                if (badge) { badge.textContent=dashboardState.audit.status || 'Saved audit'; badge.className=`dashboard-tag ${/review|partial|failed/i.test(dashboardState.audit.status) ? 'warn' : 'ok'}`; }
            }
            const cveItem = latest('cve');
            if (cveItem) {
                dashboardState.cves = { query:cveItem.title, records:[], report:cveItem.report, createdAt:cveItem.createdAt };
                dashboardSetOutput('dashCveOutput', cveItem.report);
                const input = document.getElementById('dashCveInput'); if (input) input.value = cveItem.title;
            }
            renderDashboardHistory(); renderDashboardMap(); updateDashboardMetrics();
        }
        restoreDashboardSavedState();

        window.addEventListener('online', refreshSecurityDashboard);
        window.addEventListener('offline', refreshSecurityDashboard);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && dashboardOverlay?.classList.contains('visible')) refreshSecurityDashboard();
        });
        window.setInterval(() => {
            if (dashboardOverlay?.classList.contains('visible')) refreshSecurityDashboard();
        }, 45000);
        refreshSecurityDashboard();

        // ── Public Email Finder: bounded same-origin published-address scan ──
        const emailFinderScanBtn = document.getElementById('emailFinderScanBtn');
        const emailFinderSiteInput = document.getElementById('emailFinderSiteInput');
        const emailFinderFragmentInput = document.getElementById('emailFinderFragmentInput');
        const emailFinderLengthInput = document.getElementById('emailFinderLengthInput');
        const emailFinderAuthorizedCheck = document.getElementById('emailFinderAuthorizedCheck');
        const emailFinderStatus = document.getElementById('emailFinderStatus');
        const emailFinderResultsEl = document.getElementById('emailFinderResults');
        const emailFinderCopyBtn = document.getElementById('emailFinderCopyBtn');
        const emailFinderAskAiBtn = document.getElementById('emailFinderAskAiBtn');
        const emailFinderExportJsonBtn = document.getElementById('emailFinderExportJsonBtn');
        const emailFinderExportMdBtn = document.getElementById('emailFinderExportMdBtn');
        let emailFinderResults = [];
        let emailFinderReport = '';
        const EMAIL_FINDER_MAX_PAGES = 10;
        const EMAIL_FINDER_TIMEOUT_MS = 6500;
        const EMAIL_FINDER_BLOCKED_HOSTS = [
            'gmail.com','googlemail.com','icloud.com','me.com','mac.com',
            'proton.me','protonmail.com','protonmail.ch','outlook.com',
            'hotmail.com','live.com','yahoo.com','aol.com','gmx.com','mail.com'
        ];

        function emailFinderSetStatus(message) {
            if (emailFinderStatus) emailFinderStatus.textContent = message;
        }
        function emailFinderNormalizeSite(raw) {
            const value = String(raw || '').trim();
            if (!value) throw new Error('Enter a website domain first.');
            const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
            if (url.protocol !== 'https:') throw new Error('Only public HTTPS websites are supported.');
            if (url.username || url.password || url.port) throw new Error('Credentials and custom ports are not supported.');
            const host = url.hostname.toLowerCase().replace(/\.$/, '');
            if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test')) {
                throw new Error('Local and internal hostnames are not allowed.');
            }
            if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
                throw new Error('Enter a public website hostname, not an IP address.');
            }
            if (EMAIL_FINDER_BLOCKED_HOSTS.some(blocked => host === blocked || host.endsWith(`.${blocked}`))) {
                throw new Error('Consumer mailbox-provider domains are not supported. This finder searches public website contact pages; it does not enumerate Gmail, iCloud, Proton or other provider accounts.');
            }
            url.hash = '';
            url.search = '';
            url.pathname = '/';
            return { origin: url.origin, host, root: url.href };
        }
        function emailFinderIsHtmlResponse(response) {
            return /text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type') || '');
        }
        function emailFinderExtractFromPage(doc, sourceUrl) {
            const found = new Map();
            const add = address => {
                const cleaned = String(address || '').trim().replace(/^mailto:/i, '').split('?')[0].replace(/[),.;:]+$/g, '');
                if (!/^[^\s@<>]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleaned)) return;
                if (cleaned.length > 254 || /^(?:example|test|user|name)@/i.test(cleaned)) return;
                const key = cleaned.toLowerCase();
                if (!found.has(key)) found.set(key, { email: cleaned, source: sourceUrl });
            };
            doc.querySelectorAll('a[href^="mailto:"]').forEach(link => add(link.getAttribute('href').slice(7)));
            const visibleText = doc.body ? (doc.body.innerText || doc.body.textContent || '') : '';
            const matches = visibleText.match(/[A-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi) || [];
            matches.forEach(add);
            return [...found.values()];
        }
        function emailFinderGetPriority(url, label) {
            const text = `${url.pathname} ${label || ''}`.toLowerCase();
            return /contact|about|team|staff|people|support|sales|help|security|privacy|press|media|company|directory|imprint/.test(text) ? 0 : 1;
        }
        function emailFinderBuildReport(site, pagesScanned, results, errors) {
            const lines = [
                `Public Email Finder — ${site.host}`,
                `Pages inspected: ${pagesScanned}`,
                `Publicly published addresses found: ${results.length}`,
                'Scope: same-origin public HTML pages only; no account-existence checks were performed.',
                ''
            ];
            results.forEach((item, i) => lines.push(`${i + 1}. ${item.email}\n   Source: ${item.source}`));
            if (errors.length) {
                lines.push('', 'Pages unavailable or blocked:');
                errors.slice(0, 10).forEach(error => lines.push(`- ${error}`));
            }
            lines.push('', 'Important: finding an address on a public page does not verify that the mailbox exists or is active.');
            return lines.join('\n');
        }
        function emailFinderRenderResults(results) {
            if (!emailFinderResultsEl) return;
            emailFinderResultsEl.replaceChildren();
            if (!results.length) {
                const empty = document.createElement('div'); empty.className = 'ddg-result-card';
                const p = document.createElement('p'); p.className = 'ddg-result-snippet'; p.style.margin = '0'; p.textContent = 'No matching public email addresses were found in pages this browser could access.';
                empty.appendChild(p); emailFinderResultsEl.appendChild(empty); return;
            }
            results.forEach(item => {
                const card = document.createElement('div'); card.className = 'ddg-result-card';
                const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;';
                const mail = document.createElement('a'); mail.href = `mailto:${item.email}`; mail.textContent = item.email; mail.style.cssText = 'color:#e9d5ff;font-weight:650;text-decoration:none;overflow-wrap:anywhere;';
                const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'spikey-close-btn'; copy.textContent = 'Copy'; copy.addEventListener('click', async () => {
                    try { await navigator.clipboard.writeText(item.email); copy.textContent = 'Copied'; }
                    catch (_) { copy.textContent = 'Copy unavailable'; }
                    setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
                });
                row.append(mail, copy);
                const source = document.createElement('a'); source.href = item.source; source.target = '_blank'; source.rel = 'noopener noreferrer'; source.textContent = `Source page: ${item.source}`; source.style.cssText = 'display:block;margin-top:7px;color:var(--text-dim);font-size:10px;overflow-wrap:anywhere;';
                card.append(row, source); emailFinderResultsEl.appendChild(card);
            });
        }
        function emailFinderRefreshActions() {
            const ready = emailFinderResults.length > 0 && !!emailFinderReport;
            [emailFinderCopyBtn, emailFinderAskAiBtn, emailFinderExportJsonBtn, emailFinderExportMdBtn].forEach(btn => { if (btn) btn.disabled = !ready; });
        }
        async function runPublicEmailFinder() {
            if (!emailFinderAuthorizedCheck?.checked) {
                emailFinderSetStatus('Please confirm that you own this website or have permission to inspect its public pages.');
                return;
            }
            let site;
            try { site = emailFinderNormalizeSite(emailFinderSiteInput.value); }
            catch (error) { emailFinderSetStatus(error.message || 'Invalid website.'); return; }
            const fragment = String(emailFinderFragmentInput?.value || '').trim().toLowerCase();
            const requiredLength = String(emailFinderLengthInput?.value || '').trim();
            const localLength = requiredLength ? Number(requiredLength) : null;
            if (requiredLength && (!Number.isInteger(localLength) || localLength < 1 || localLength > 64)) {
                emailFinderSetStatus('Mailbox length must be a whole number from 1 to 64.'); return;
            }
            emailFinderScanBtn.disabled = true;
            emailFinderScanBtn.textContent = 'Scanning…';
            emailFinderResults = []; emailFinderReport = ''; emailFinderRefreshActions();
            emailFinderRenderResults([]);
            const queue = [{ url: site.root, priority: 0 }];
            const queued = new Set([site.root]);
            const visited = new Set();
            const collected = new Map();
            const errors = [];
            let scanned = 0;
            const seedPaths = ['/contact', '/contact-us', '/about', '/about-us', '/team', '/support', '/security', '/privacy'];
            for (const path of seedPaths) {
                const candidate = new URL(path, site.origin).href;
                if (!queued.has(candidate)) { queue.push({ url: candidate, priority: 0 }); queued.add(candidate); }
            }
            try {
                while (queue.length && scanned < EMAIL_FINDER_MAX_PAGES) {
                    queue.sort((a, b) => a.priority - b.priority);
                    const current = queue.shift();
                    if (!current || visited.has(current.url)) continue;
                    visited.add(current.url);
                    emailFinderSetStatus(`Inspecting page ${scanned + 1}/${EMAIL_FINDER_MAX_PAGES}: ${new URL(current.url).pathname}\nOnly same-origin public HTML pages are considered.`);
                    const controller = new AbortController();
                    const timer = setTimeout(() => controller.abort(), EMAIL_FINDER_TIMEOUT_MS);
                    try {
                        const response = await fetch(current.url, {
                            method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'follow',
                            headers: { 'Accept': 'text/html,application/xhtml+xml' }, signal: controller.signal
                        });
                        scanned++;
                        if (!response.ok) { errors.push(`${new URL(current.url).pathname}: HTTP ${response.status}`); continue; }
                        if (!emailFinderIsHtmlResponse(response)) { errors.push(`${new URL(current.url).pathname}: not an HTML page`); continue; }
                        const finalUrl = new URL(response.url || current.url);
                        if (finalUrl.origin !== site.origin) { errors.push(`${new URL(current.url).pathname}: redirected outside the entered site; skipped`); continue; }
                        const html = await response.text();
                        const doc = new DOMParser().parseFromString(html, 'text/html');
                        emailFinderExtractFromPage(doc, finalUrl.href).forEach(item => {
                            const key = item.email.toLowerCase();
                            if (!collected.has(key)) collected.set(key, item);
                        });
                        doc.querySelectorAll('a[href]').forEach(link => {
                            if (queue.length + visited.size >= 80) return;
                            try {
                                const next = new URL(link.getAttribute('href'), finalUrl.href);
                                if (next.origin !== site.origin || next.protocol !== 'https:') return;
                                if (/\.(?:pdf|png|jpe?g|gif|svg|webp|zip|mp4|mp3|css|js)(?:$|\?)/i.test(next.pathname)) return;
                                next.hash = ''; next.search = '';
                                const href = next.href;
                                if (queued.has(href) || visited.has(href)) return;
                                const priority = emailFinderGetPriority(next, link.textContent || link.getAttribute('aria-label') || '');
                                if (priority === 0) { queued.add(href); queue.push({ url: href, priority }); }
                            } catch (_) {}
                        });
                    } catch (error) {
                        scanned++;
                        const reason = error && error.name === 'AbortError' ? 'timed out' : 'blocked by browser/CORS or network policy';
                        errors.push(`${new URL(current.url).pathname}: ${reason}`);
                    } finally { clearTimeout(timer); }
                }
                let results = [...collected.values()];
                if (fragment) results = results.filter(item => item.email.toLowerCase().includes(fragment));
                if (localLength !== null) results = results.filter(item => item.email.split('@')[0].length === localLength);
                results.sort((a, b) => a.email.localeCompare(b.email));
                emailFinderResults = results.slice(0, 100);
                emailFinderReport = emailFinderBuildReport(site, scanned, emailFinderResults, errors);
                emailFinderRenderResults(emailFinderResults);
                emailFinderRefreshActions();
                const resultLine = `${emailFinderResults.length} public address(es) found across ${scanned} page(s).`;
                const failureLine = errors.length ? ` ${errors.length} page(s) could not be inspected (often due to CORS, timeouts, or missing pages).` : '';
                emailFinderSetStatus(`${resultLine}${failureLine}\nNo provider account registration was queried. A listed address is not mailbox-verified.`);
                if (typeof dashboardSaveHistory === 'function') {
                    dashboardSaveHistory('public-email-finder', site.host, resultLine, { report: emailFinderReport });
                }
            } finally {
                emailFinderScanBtn.disabled = false;
                emailFinderScanBtn.textContent = 'Find Public Emails';
            }
        }
        emailFinderScanBtn?.addEventListener('click', runPublicEmailFinder);
        emailFinderSiteInput?.addEventListener('keydown', event => { if (event.key === 'Enter') runPublicEmailFinder(); });
        emailFinderCopyBtn?.addEventListener('click', async () => {
            const text = emailFinderResults.map(item => item.email).join('\n');
            try { await navigator.clipboard.writeText(text); emailFinderCopyBtn.textContent = 'Copied'; }
            catch (_) { emailFinderCopyBtn.textContent = 'Clipboard unavailable'; }
            setTimeout(() => { emailFinderCopyBtn.textContent = 'Copy Addresses'; }, 1400);
        });
        emailFinderAskAiBtn?.addEventListener('click', () => sendContextToSpikeyAI('Public Email Finder', emailFinderReport));
        emailFinderExportJsonBtn?.addEventListener('click', () => exportDossier('Public Email Finder', emailFinderReport, 'json', { results: emailFinderResults }));
        emailFinderExportMdBtn?.addEventListener('click', () => exportDossier('Public Email Finder', emailFinderReport, 'md', { results: emailFinderResults }));
        document.getElementById('closeEmailFinderBtn')?.addEventListener('click', openHomeView);

        // ── Public Profile Search: public index links + expanded directory ──
        // The user must confirm this is their own account or they have permission.
        // This UI generates public search/profile links only; it does not probe login,
        // recovery, private APIs, or fire thousands of requests at third-party sites.
        let publicProfilePlatforms = [
            { id:'web', label:'Entire public web', domains:[] },
            { id:'github', label:'GitHub', domains:['github.com'] },
            { id:'gitlab', label:'GitLab', domains:['gitlab.com'] },
            { id:'reddit', label:'Reddit', domains:['reddit.com'] },
            { id:'instagram', label:'Instagram', domains:['instagram.com'] },
            { id:'facebook', label:'Facebook', domains:['facebook.com'] },
            { id:'x', label:'X / Twitter', domains:['x.com','twitter.com'] },
            { id:'tiktok', label:'TikTok', domains:['tiktok.com'] },
            { id:'youtube', label:'YouTube', domains:['youtube.com'] },
            { id:'linkedin', label:'LinkedIn', domains:['linkedin.com'] },
            { id:'pinterest', label:'Pinterest', domains:['pinterest.com'] },
            { id:'threads', label:'Threads', domains:['threads.net'] },
            { id:'bluesky', label:'Bluesky', domains:['bsky.app'] },
            { id:'twitch', label:'Twitch', domains:['twitch.tv'] },
            { id:'steam', label:'Steam', domains:['steamcommunity.com'] },
            { id:'medium', label:'Medium', domains:['medium.com'] },
            { id:'devto', label:'DEV Community', domains:['dev.to'] },
            { id:'stackoverflow', label:'Stack Overflow', domains:['stackoverflow.com'] },
            { id:'roblox', label:'Roblox', domains:['roblox.com'] },
            { id:'npm', label:'npm', domains:['npmjs.com'] },
            { id:'keybase', label:'Keybase', domains:['keybase.io'] },
            { id:'behance', label:'Behance', domains:['behance.net'] },
            { id:'dribbble', label:'Dribbble', domains:['dribbble.com'] },
            { id:'substack', label:'Substack', domains:['substack.com'] }
        ];
        const PUBLIC_PROFILE_MAX_PLATFORMS = 10000;
        const PUBLIC_PROFILE_CHECKBOX_RENDER_LIMIT = 120;
        const publicProfileSelectedIds = new Set(publicProfilePlatforms.map(platform => platform.id));
        const MAIGRET_META_URL = 'https://raw.githubusercontent.com/soxoj/maigret/main/maigret/resources/db_meta.json';
        let publicProfileCatalog = [];
        let publicProfileCatalogMeta = null;
        let publicProfileCatalogLoaded = false;
        const publicProfilePlatformsEl = document.getElementById('publicProfilePlatforms');
        const publicProfileQueryInput = document.getElementById('publicProfileQueryInput');
        const publicProfileCustomDomainInput = document.getElementById('publicProfileCustomDomainInput');
        const publicProfileAuthorizedCheck = document.getElementById('publicProfileAuthorizedCheck');
        const publicProfileSearchBtn = document.getElementById('publicProfileSearchBtn');
        const publicProfileSelectAllBtn = document.getElementById('publicProfileSelectAllBtn');
        const publicProfileClearAllBtn = document.getElementById('publicProfileClearAllBtn');
        const publicProfileCopyBtn = document.getElementById('publicProfileCopyBtn');
        const publicProfileAskAiBtn = document.getElementById('publicProfileAskAiBtn');
        const publicProfileExportJsonBtn = document.getElementById('publicProfileExportJsonBtn');
        const publicProfileExportMdBtn = document.getElementById('publicProfileExportMdBtn');
        const publicProfileStatus = document.getElementById('publicProfileStatus');
        const publicProfileResultsEl = document.getElementById('publicProfileResults');
        const publicProfileSourceUrlInput = document.getElementById('publicProfileSourceUrlInput');
        const publicProfileHandleInput = document.getElementById('publicProfileHandleInput');
        const publicProfileLinkedCheckBtn = document.getElementById('publicProfileLinkedCheckBtn');
        const publicProfileLinkedStatus = document.getElementById('publicProfileLinkedStatus');
        const publicProfileLinkedResultsEl = document.getElementById('publicProfileLinkedResults');
        const publicProfileCatalogLoadBtn = document.getElementById('publicProfileCatalogLoadBtn');
        const publicProfileCatalogStatus = document.getElementById('publicProfileCatalogStatus');
        const publicProfileCatalogFilter = document.getElementById('publicProfileCatalogFilter');
        const publicProfileAddMatchesBtn = document.getElementById('publicProfileAddMatchesBtn');
        const publicProfileCatalogResults = document.getElementById('publicProfileCatalogResults');
        let publicProfileSearchReport = '';
        let publicProfileSearchQueries = [];
        let publicProfileLinkedAccounts = [];
        let publicProfileLinkedReport = '';
        let publicProfileFirstRender = true;
        let publicProfileResultsPage = 0;
        const PUBLIC_PROFILE_RESULTS_PAGE_SIZE = 80;
        const publicProfileSelectionCount = document.getElementById('publicProfileSelectionCount');
        const publicProfileNameMatchCheck = document.getElementById('publicProfileNameMatchCheck');

        function updatePublicProfileSelectionCount() {
            if (publicProfileSelectionCount) {
                publicProfileSelectionCount.textContent = `${publicProfileSelectedIds.size.toLocaleString()} selected · maximum ${PUBLIC_PROFILE_MAX_PLATFORMS.toLocaleString()}`;
            }
        }

        function publicProfileSetStatus(message) {
            if (publicProfileStatus) publicProfileStatus.textContent = message;
        }
        function publicProfileSetCatalogStatus(message) {
            if (publicProfileCatalogStatus) publicProfileCatalogStatus.textContent = message;
        }
        function renderPublicProfilePlatformChecks(newlyAddedId = '') {
            if (!publicProfilePlatformsEl) return;
            const newlyAdded = new Set(Array.isArray(newlyAddedId) ? newlyAddedId : (newlyAddedId ? [newlyAddedId] : []));
            newlyAdded.forEach(id => { if (publicProfileSelectedIds.size < PUBLIC_PROFILE_MAX_PLATFORMS) publicProfileSelectedIds.add(id); });

            // Keep the checkbox DOM small even when the live catalog contains 10K+ sites.
            // Built-ins stay visible; the newest selected catalog entries occupy the rest.
            const builtIns = publicProfilePlatforms.slice(0, 24);
            const addedSelected = publicProfilePlatforms.slice(24).filter(platform => publicProfileSelectedIds.has(platform.id));
            const visible = [...builtIns, ...addedSelected.slice(-Math.max(0, PUBLIC_PROFILE_CHECKBOX_RENDER_LIMIT - builtIns.length))];
            publicProfilePlatformsEl.replaceChildren();
            visible.forEach(platform => {
                const label = document.createElement('label');
                label.style.cssText = 'display:flex;align-items:center;gap:7px;padding:8px 9px;border:1px solid rgba(233,213,255,.14);border-radius:10px;background:rgba(255,255,255,.035);color:rgba(243,232,255,.82);font-size:10.5px;';
                const input = document.createElement('input'); input.type='checkbox'; input.value=platform.id; input.dataset.profilePlatform='1';
                input.checked = publicProfileSelectedIds.has(platform.id);
                input.style.accentColor='var(--accent)';
                input.addEventListener('change', () => {
                    if (input.checked) {
                        if (publicProfileSelectedIds.size >= PUBLIC_PROFILE_MAX_PLATFORMS) {
                            input.checked = false;
                            publicProfileSetCatalogStatus(`Selection limit reached (${PUBLIC_PROFILE_MAX_PLATFORMS.toLocaleString()}). Clear some selected sites first.`);
                            return;
                        }
                        publicProfileSelectedIds.add(platform.id);
                    } else publicProfileSelectedIds.delete(platform.id);
                    updatePublicProfileSelectionCount();
                });
                const text = document.createElement('span'); text.textContent=platform.label;
                label.append(input,text); publicProfilePlatformsEl.appendChild(label);
            });
            const note = document.createElement('p');
            note.className='dashboard-footnote'; note.style.cssText='grid-column:1/-1;margin:2px 0 0;';
            note.textContent = `${publicProfileSelectedIds.size.toLocaleString()} sites selected. The checkbox list is intentionally limited to ${visible.length} visible entries; use the full directory above to search and select the rest without loading thousands of controls.`;
            publicProfilePlatformsEl.appendChild(note);
            updatePublicProfileSelectionCount();
            publicProfileFirstRender = false;
        }
        renderPublicProfilePlatformChecks();
        publicProfileSelectAllBtn?.addEventListener('click', () => {
            const shown = [...(publicProfilePlatformsEl?.querySelectorAll('input[data-profile-platform]') || [])];
            shown.forEach(input => { if (publicProfileSelectedIds.size < PUBLIC_PROFILE_MAX_PLATFORMS) publicProfileSelectedIds.add(input.value); });
            renderPublicProfilePlatformChecks();
        });
        publicProfileClearAllBtn?.addEventListener('click', () => {
            publicProfileSelectedIds.clear();
            renderPublicProfilePlatformChecks();
        });

        function normalizePublicProfileDomain(raw) {
            const value = String(raw || '').trim();
            if (!value) return '';
            let url;
            try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); }
            catch (_) { throw new Error('Enter a valid app domain, such as app.example.'); }
            const host = url.hostname.toLowerCase().replace(/\.$/, '');
            if (url.protocol !== 'https:' || url.username || url.password || url.port || !host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test') || host.includes(':') || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) {
                throw new Error('Use a public HTTPS hostname only; IPs, local hosts, credentials and custom ports are not accepted.');
            }
            return host;
        }
        function normalizePublicProfileSourceUrl(raw) {
            const value = String(raw || '').trim();
            if (!value) throw new Error('Enter a public HTTPS profile or website URL.');
            let url;
            try { url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`); }
            catch (_) { throw new Error('Enter a valid public profile URL.'); }
            const host = url.hostname.toLowerCase().replace(/\.$/, '');
            if (url.protocol !== 'https:' || url.username || url.password || url.port || !host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test') || host.includes(':') || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) {
                throw new Error('Use a public HTTPS hostname only; IPs, local hosts, credentials and custom ports are not accepted.');
            }
            url.hash = '';
            return url;
        }
        function publicProfileIsIgnoredExternalHost(host) {
            return /(^|\.)(?:google|bing|duckduckgo|gstatic|googleapis|doubleclick|facebook\.net|cloudflare|w3\.org|schema\.org|gravatar|fontawesome|jsdelivr|cdnjs|unpkg)\./i.test(host) || /^(?:www\.)?(?:google|bing|duckduckgo)\./i.test(host);
        }
        function publicProfileGetPlatformLabel(host) {
            const found = publicProfilePlatforms.find(platform => (platform.domains || []).some(domain => host === domain || host.endsWith(`.${domain}`)));
            if (found) return found.label;
            const catalogFound = publicProfileCatalog.find(platform => (platform.domains || []).some(domain => host === domain || host.endsWith(`.${domain}`)));
            return catalogFound?.label || 'Public app / profile';
        }
        function publicProfileRenderLinkedAccounts(items) {
            if (!publicProfileLinkedResultsEl) return;
            publicProfileLinkedResultsEl.replaceChildren();
            if (!items.length) {
                const empty = document.createElement('div'); empty.className = 'ddg-result-card';
                const p = document.createElement('p'); p.className = 'ddg-result-snippet';
                p.textContent = 'No explicitly linked public app/profile URLs were found on this page. A CORS-blocked page is not evidence that no links exist.';
                empty.appendChild(p); publicProfileLinkedResultsEl.appendChild(empty); return;
            }
            items.forEach(item => {
                const card = document.createElement('div'); card.className = 'ddg-result-card';
                const row = document.createElement('div'); row.style.cssText = 'display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;';
                const name = document.createElement('strong'); name.textContent = item.platform; name.style.cssText = 'color:#faf5ff;font-size:12px;';
                const badge = document.createElement('span'); badge.className = 'dashboard-tag'; badge.textContent = `${item.confidence}% · ${item.evidence}${item.sameHandle ? ' · same handle path' : ''}`;
                row.append(name, badge);
                const link = document.createElement('button'); link.type = 'button'; link.className = 'spikey-close-btn'; link.textContent = 'Open public link';
                link.style.cssText = 'display:block;margin-top:8px;max-width:100%;overflow-wrap:anywhere;';
                link.addEventListener('click', () => openLive(item.url, { title: `${item.platform} public profile`, snippet: `This URL was explicitly linked from ${item.source}. Evidence: ${item.evidence}. A matching username path is only a lead, not proof of account ownership.`, source: 'Explicit public cross-link' }));
                const urlText = document.createElement('p'); urlText.className = 'ddg-result-url'; urlText.textContent = item.url;
                const source = document.createElement('p'); source.className = 'ddg-result-snippet'; source.style.cssText = 'margin:7px 0 0;font-size:10px;'; source.textContent = `Found on ${item.source}`;
                card.append(row, urlText, link, source); publicProfileLinkedResultsEl.appendChild(card);
            });
        }
        function publicProfilePathHasHandle(url, handle) {
            if (!handle) return false;
            let segments = [];
            try { segments = new URL(url).pathname.split('/').filter(Boolean).map(segment => { try { return decodeURIComponent(segment).replace(/^@/, '').toLowerCase(); } catch (_) { return segment.replace(/^@/, '').toLowerCase(); } }); } catch (_) { return false; }
            const wanted = handle.replace(/^@/, '').toLowerCase();
            return segments.includes(wanted);
        }
        async function runPublicProfileLinkedCheck() {
            if (!publicProfileAuthorizedCheck?.checked) {
                if (publicProfileLinkedStatus) publicProfileLinkedStatus.textContent = 'Confirm that this is your own website/profile or that you have permission to audit its public links.';
                return;
            }
            let sourceUrl;
            try { sourceUrl = normalizePublicProfileSourceUrl(publicProfileSourceUrlInput?.value); }
            catch (error) { if (publicProfileLinkedStatus) publicProfileLinkedStatus.textContent = error.message; return; }
            const compareHandle = String(publicProfileHandleInput?.value || '').trim().replace(/^@/, '').toLowerCase();
            if (compareHandle && !/^[a-z0-9._-]{2,80}$/i.test(compareHandle)) {
                if (publicProfileLinkedStatus) publicProfileLinkedStatus.textContent = 'For handle comparison, use 2–80 letters, numbers, periods, underscores or hyphens.';
                return;
            }

            publicProfileLinkedCheckBtn.disabled = true;
            publicProfileLinkedCheckBtn.textContent = 'Auditing…';
            publicProfileLinkedAccounts = []; publicProfileLinkedReport = '';
            publicProfileRenderLinkedAccounts([]);
            const MAX_PAGES = 16;
            const MAX_DEPTH = 2;
            const PAGE_TIMEOUT_MS = 4500;
            const queue = [{ href:sourceUrl.href, depth:0, priority:-1 }];
            const queued = new Set([sourceUrl.href]);
            const visited = new Set();
            const found = new Map();
            const errors = [];
            let scanned = 0;
            let sourcePageTitle = '';
            const sourceOrigin = sourceUrl.origin;

            const pagePriority = (url, label='') => {
                const value = `${url.pathname} ${label}`.toLowerCase();
                if (/about|contact|social|links|profile|bio|team|connect|community|follow|author/.test(value)) return 0;
                if (/privacy|terms|login|signin|signup|search|tag|category|archive/.test(value)) return 4;
                return 2;
            };
            const addCandidate = (rawHref, evidence, confidence, sourcePage) => {
                try {
                    const u = new URL(rawHref, sourcePage);
                    if (!['https:','http:'].includes(u.protocol) || u.username || u.password) return;
                    const host = u.hostname.toLowerCase().replace(/^www\./, '');
                    if (!host || host === sourceUrl.hostname.replace(/^www\./, '') || publicProfileIsIgnoredExternalHost(host)) return;
                    if (/\.(?:png|jpe?g|gif|svg|webp|ico|css|js|pdf|zip|mp4|mp3)(?:$|\?)/i.test(u.pathname)) return;
                    u.hash = '';
                    const key = u.href;
                    const candidate = { url:key, host, platform:publicProfileGetPlatformLabel(host), source:sourcePage, sources:[sourcePage], evidence, confidence, sameHandle:publicProfilePathHasHandle(key, compareHandle) };
                    if (!found.has(key)) found.set(key, candidate);
                    else {
                        const old = found.get(key);
                        if (!old.sources.includes(sourcePage)) old.sources.push(sourcePage);
                        if (confidence > old.confidence) { old.confidence = confidence; old.evidence = evidence; }
                    }
                } catch (_) {}
            };
            const scanPage = async page => {
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
                try {
                    const response = await fetch(page.href, {
                        method:'GET', mode:'cors', credentials:'omit', redirect:'follow',
                        headers:{'Accept':'text/html,application/xhtml+xml'}, signal:controller.signal
                    });
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    if (!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type') || '')) throw new Error('not an HTML page');
                    const finalUrl = new URL(response.url || page.href);
                    if (finalUrl.origin !== sourceOrigin) throw new Error('redirected outside the source website; skipped');
                    const html = await response.text();
                    if (html.length > 1_500_000) throw new Error('page exceeded the 1.5 MB inspection limit');
                    const doc = new DOMParser().parseFromString(html, 'text/html');
                    if (page.href === sourceUrl.href) sourcePageTitle = (doc.querySelector('meta[property="og:title"]')?.content || doc.title || '').trim().slice(0, 180);

                    doc.querySelectorAll('a[href]').forEach(anchor => {
                        const href = anchor.getAttribute('href') || '';
                        const rel = String(anchor.getAttribute('rel') || '').toLowerCase().split(/\s+/);
                        const isRelMe = rel.includes('me');
                        let target;
                        try { target = new URL(href, finalUrl.href); } catch (_) { return; }
                        if (target.origin === sourceOrigin) {
                            if (page.depth >= MAX_DEPTH || target.protocol !== 'https:') return;
                            if (/\.(?:png|jpe?g|gif|svg|webp|ico|css|js|pdf|zip|mp4|mp3)(?:$|\?)/i.test(target.pathname)) return;
                            target.hash = ''; target.search = '';
                            const nextHref = target.href;
                            if (!queued.has(nextHref) && !visited.has(nextHref) && queued.size < 100) {
                                queued.add(nextHref);
                                queue.push({ href:nextHref, depth:page.depth+1, priority:pagePriority(target, anchor.textContent || anchor.getAttribute('aria-label') || '') });
                            }
                            return;
                        }
                        if (isRelMe) addCandidate(target.href, 'rel="me" self-link', 100, finalUrl.href);
                        else {
                            const host = target.hostname.toLowerCase().replace(/^www\./, '');
                            const known = publicProfilePlatforms.some(platform => (platform.domains || []).some(domain => host === domain || host.endsWith(`.${domain}`))) || publicProfileCatalog.some(platform => (platform.domains || []).some(domain => host === domain || host.endsWith(`.${domain}`)));
                            if (known) addCandidate(target.href, 'Direct link to recognized public platform', 94, finalUrl.href);
                        }
                    });
                    doc.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
                        try {
                            const data = JSON.parse(script.textContent || 'null');
                            const walk = value => {
                                if (!value) return;
                                if (Array.isArray(value)) { value.forEach(walk); return; }
                                if (typeof value !== 'object') return;
                                const sameAs = value.sameAs;
                                (Array.isArray(sameAs) ? sameAs : sameAs ? [sameAs] : []).forEach(url => { if (typeof url === 'string') addCandidate(url, 'schema.org sameAs', 100, finalUrl.href); });
                                Object.values(value).forEach(child => { if (child && typeof child === 'object') walk(child); });
                            };
                            walk(data);
                        } catch (_) {}
                    });
                    return true;
                } catch (error) {
                    const detail = error?.name === 'AbortError' ? 'timed out' : (error?.message || 'blocked by browser/CORS');
                    errors.push(`${new URL(page.href).pathname}: ${detail}`);
                    return false;
                } finally { clearTimeout(timeout); }
            };

            try {
                // A small worker pool keeps this an ordinary, polite same-site public-page audit.
                async function worker() {
                    while (queue.length && visited.size < MAX_PAGES) {
                        queue.sort((a,b) => a.priority-b.priority || a.depth-b.depth);
                        const page = queue.shift();
                        if (!page || visited.has(page.href) || visited.size >= MAX_PAGES) continue;
                        visited.add(page.href);
                        if (publicProfileLinkedStatus) publicProfileLinkedStatus.textContent = `Checking authorized website pages… ${visited.size}/${MAX_PAGES} maximum. Found ${found.size} explicitly linked profile URL(s) so far.`;
                        await scanPage(page);
                        scanned++;
                    }
                }
                await Promise.all([worker(), worker(), worker()]);
                publicProfileLinkedAccounts = [...found.values()].sort((a,b) => Number(b.sameHandle)-Number(a.sameHandle) || b.confidence-a.confidence || a.platform.localeCompare(b.platform) || a.url.localeCompare(b.url)).slice(0,150);
                const sameHandleCount = publicProfileLinkedAccounts.filter(item => item.sameHandle).length;
                publicProfileLinkedReport = [
                    'Authorized public website cross-link audit',
                    `Starting URL: ${sourceUrl.href}`,
                    `Public page title: ${sourcePageTitle || 'Not available'}`,
                    `Pages read: ${scanned} (maximum ${MAX_PAGES}; same origin only)`,
                    `Checked: ${new Date().toISOString()}`,
                    `Handle comparison: ${compareHandle || 'not supplied'}`,
                    'Method: only explicit rel="me", schema.org sameAs, and direct links to recognized public platforms were included. Internal navigation was followed only on the supplied website, up to two link levels.',
                    'Same-handle means the exact supplied handle appears in a linked URL path; it is a lead, not proof of shared ownership.',
                    'Privacy boundary: no DOB, inferred age, account-created date, login/recovery endpoint, private API, or breach data was collected. This does not claim to enumerate every account on the internet.',
                    `Pages blocked or unavailable: ${errors.length}`,
                    ...errors.slice(0,20).map(error => `Page limitation: ${error}`),
                    ...publicProfileLinkedAccounts.map((item,i) => `${i+1}. ${item.platform} — ${item.url} — ${item.confidence}% — ${item.evidence} — same handle path: ${item.sameHandle ? 'yes' : 'no'} — source page(s): ${item.sources.join(', ')}`)
                ].join('\n');
                publicProfileRenderLinkedAccounts(publicProfileLinkedAccounts);
                const status = publicProfileLinkedAccounts.length
                    ? `Read ${scanned} same-site public page(s). Found ${publicProfileLinkedAccounts.length} explicitly linked public profile URL(s); ${sameHandleCount} contain the exact supplied username in their URL path. These are link leads, not identity proof.`
                    : `Read ${scanned} same-site public page(s); no explicit public profile links were found. ${errors.length} page(s) were blocked or unavailable. This does not mean no accounts exist.`;
                if (publicProfileLinkedStatus) publicProfileLinkedStatus.textContent = `${status}${sourcePageTitle ? ` Source page title: ${sourcePageTitle}.` : ''}`;
                if (typeof dashboardSaveHistory === 'function') dashboardSaveHistory('linked-account-audit', sourceUrl.hostname, status, { report:publicProfileLinkedReport, links:publicProfileLinkedAccounts });
            } catch (error) {
                const detail = error?.message || 'The browser could not read this website.';
                if (publicProfileLinkedStatus) publicProfileLinkedStatus.textContent = `${detail} Browser CORS or site access rules may block the audit; no account match is inferred.`;
            } finally {
                publicProfileLinkedCheckBtn.disabled = false;
                publicProfileLinkedCheckBtn.textContent = 'Check linked accounts';
            }
        }
        publicProfileLinkedCheckBtn?.addEventListener('click', runPublicProfileLinkedCheck);
        publicProfileSourceUrlInput?.addEventListener('keydown', event => { if (event.key === 'Enter') runPublicProfileLinkedCheck(); });

        async function loadPublicProfileCatalog() {
            if (publicProfileCatalogLoaded) {
                publicProfileSetCatalogStatus(`${publicProfileCatalog.length.toLocaleString()} public-site entries loaded.`);
                renderPublicProfileCatalogResults();
                return;
            }
            if (publicProfileCatalogLoadBtn) { publicProfileCatalogLoadBtn.disabled = true; publicProfileCatalogLoadBtn.textContent = 'Loading directory…'; }
            publicProfileSetCatalogStatus('Fetching the live public-site database…');
            try {
                const metaResponse = await fetch(MAIGRET_META_URL, { cache:'no-store', credentials:'omit' });
                if (!metaResponse.ok) throw new Error(`Directory metadata returned HTTP ${metaResponse.status}.`);
                const meta = await metaResponse.json();
                const dataUrl = new URL(String(meta.data_url || ''));
                if (dataUrl.protocol !== 'https:' || dataUrl.hostname !== 'raw.githubusercontent.com' || !dataUrl.pathname.includes('/soxoj/maigret/')) {
                    throw new Error('The directory metadata returned an unexpected data source.');
                }
                const dataResponse = await fetch(dataUrl.href, { cache:'no-store', credentials:'omit' });
                if (!dataResponse.ok) throw new Error(`Public-site database returned HTTP ${dataResponse.status}.`);
                const data = await dataResponse.json();
                const records = data && typeof data === 'object' ? (data.sites && typeof data.sites === 'object' ? data.sites : data) : {};
                const entries = [];
                for (const [name, record] of Object.entries(records)) {
                    if (!record || typeof record !== 'object' || record.disabled === true) continue;
                    const template = typeof record.url === 'string' ? record.url : '';
                    const main = typeof record.urlMain === 'string' ? record.urlMain : '';
                    let host = '';
                    try {
                        const sample = (template || main).replaceAll('{username}', 'void-user').replaceAll('{urlMain}', main).replaceAll('{urlSubpath}', '');
                        host = new URL(sample).hostname.toLowerCase().replace(/^www\./, '');
                    } catch (_) { continue; }
                    if (!host || host === 'localhost' || host.endsWith('.local')) continue;
                    const tags = Array.isArray(record.tags) ? record.tags.filter(x => typeof x === 'string').slice(0, 8) : [];
                    entries.push({
                        id:`maigret:${name}`,
                        label:String(name).slice(0, 100),
                        domains:[host],
                        profileTemplate:template.includes('{username}') ? template : '',
                        urlMain:main,
                        tags,
                        source:'Maigret public site directory'
                    });
                }
                entries.sort((a,b) => a.label.localeCompare(b.label));
                publicProfileCatalog = entries;
                publicProfileCatalogMeta = meta;
                publicProfileCatalogLoaded = true;
                publicProfileSetCatalogStatus(`${entries.length.toLocaleString()} usable public-site entries loaded · database updated ${String(meta.updated_at || 'date not supplied').slice(0,10)}.`);
                renderPublicProfileCatalogResults();
            } catch (error) {
                publicProfileSetCatalogStatus(`Could not load directory: ${error?.message || error}. Your built-in platform list still works.`);
            } finally {
                if (publicProfileCatalogLoadBtn) { publicProfileCatalogLoadBtn.disabled = false; publicProfileCatalogLoadBtn.textContent = publicProfileCatalogLoaded ? 'Refresh directory' : 'Load expanded directory'; }
            }
        }
        function getFilteredPublicProfileCatalog() {
            const term = String(publicProfileCatalogFilter?.value || '').trim().toLowerCase();
            return publicProfileCatalog.filter(site => !term || site.label.toLowerCase().includes(term) || site.tags.some(tag => tag.toLowerCase().includes(term)) || site.domains.some(domain => domain.includes(term)));
        }
        function addFilteredPublicProfileSites() {
            if (!publicProfileCatalogLoaded) return;
            const matches = getFilteredPublicProfileCatalog();
            const room = Math.max(0, PUBLIC_PROFILE_MAX_PLATFORMS - publicProfileSelectedIds.size);
            const toSelect = matches.filter(site => !publicProfileSelectedIds.has(site.id)).slice(0, room);
            if (!toSelect.length) {
                publicProfileSetCatalogStatus(room ? 'All matching sites are already selected.' : `Selection limit reached (${PUBLIC_PROFILE_MAX_PLATFORMS.toLocaleString()}). Clear unused sites first.`);
                return;
            }
            const existing = new Set(publicProfilePlatforms.map(item => item.id));
            toSelect.forEach(site => {
                if (!existing.has(site.id)) { publicProfilePlatforms.push(site); existing.add(site.id); }
                publicProfileSelectedIds.add(site.id);
            });
            renderPublicProfilePlatformChecks();
            renderPublicProfileCatalogResults();
            publicProfileSetCatalogStatus(`Selected ${toSelect.length.toLocaleString()} additional matching sites. ${publicProfileSelectedIds.size.toLocaleString()}/${PUBLIC_PROFILE_MAX_PLATFORMS.toLocaleString()} selected. These are public search links, not verified accounts.`);
        }
        publicProfileAddMatchesBtn?.addEventListener('click', addFilteredPublicProfileSites);
        function renderPublicProfileCatalogResults() {
            if (!publicProfileCatalogResults) return;
            publicProfileCatalogResults.replaceChildren();
            if (!publicProfileCatalogLoaded) {
                const note = document.createElement('div'); note.className='ddg-result-snippet'; note.textContent='Load the directory to search the full set of public-site entries.'; publicProfileCatalogResults.appendChild(note);
                if (publicProfileAddMatchesBtn) publicProfileAddMatchesBtn.disabled = true;
                return;
            }
            const matches = getFilteredPublicProfileCatalog();
            if (publicProfileAddMatchesBtn) publicProfileAddMatchesBtn.disabled = matches.length === 0;
            const count = document.createElement('p'); count.className='ddg-result-snippet'; count.style.margin='0 0 4px'; count.textContent=`${matches.length.toLocaleString()} matches in the live directory · showing up to 60 here. Use “Select matching sites” to select up to your 10,000-site limit.`; publicProfileCatalogResults.appendChild(count);
            if (!matches.length) { const empty=document.createElement('p'); empty.className='ddg-result-snippet'; empty.textContent='No matching site names. Try a shorter search.'; publicProfileCatalogResults.appendChild(empty); return; }
            matches.slice(0,60).forEach(site => {
                const row=document.createElement('div'); row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid rgba(233,213,255,.12);border-radius:9px;background:rgba(255,255,255,.025);';
                const copy=document.createElement('div'); copy.style.minWidth='0';
                const title=document.createElement('strong'); title.textContent=site.label; title.style.cssText='display:block;color:#faf5ff;font-size:11px;';
                const meta=document.createElement('span'); meta.textContent=`${site.domains[0]}${site.tags.length ? ' · '+site.tags.slice(0,3).join(', ') : ''}`; meta.style.cssText='display:block;color:var(--text-dim);font-size:9px;overflow-wrap:anywhere;';
                copy.append(title,meta);
                const already=publicProfileSelectedIds.has(site.id);
                const add=document.createElement('button'); add.type='button'; add.className='spikey-close-btn'; add.textContent=already?'Selected':'Add'; add.disabled=already; add.style.flexShrink='0';
                add.addEventListener('click',()=>{
                    if (publicProfileSelectedIds.size >= PUBLIC_PROFILE_MAX_PLATFORMS) { publicProfileSetCatalogStatus(`Selection limit reached (${PUBLIC_PROFILE_MAX_PLATFORMS.toLocaleString()}). Clear unused platforms first.`); return; }
                    if (!publicProfilePlatforms.some(item=>item.id===site.id)) publicProfilePlatforms.push(site);
                    publicProfileSelectedIds.add(site.id);
                    renderPublicProfilePlatformChecks();
                    renderPublicProfileCatalogResults();
                    publicProfileSetCatalogStatus(`${site.label} selected. ${publicProfileSelectedIds.size.toLocaleString()}/${PUBLIC_PROFILE_MAX_PLATFORMS.toLocaleString()} selected.`);
                });
                row.append(copy,add); publicProfileCatalogResults.appendChild(row);
            });
        }
        publicProfileCatalogLoadBtn?.addEventListener('click', loadPublicProfileCatalog);
        publicProfileCatalogFilter?.addEventListener('input', renderPublicProfileCatalogResults);

        function publicProfileBuildSearchUrls(query) {
            const encoded = encodeURIComponent(query);
            return {
                Google: `https://www.google.com/search?q=${encoded}`,
                Bing: `https://www.bing.com/search?q=${encoded}`,
                DuckDuckGo: `https://duckduckgo.com/?q=${encoded}`
            };
        }
        function publicProfileBuildDirectProfileUrl(platform, username) {
            if (!platform?.profileTemplate) return '';
            const encoded = encodeURIComponent(username);
            let result = platform.profileTemplate.replaceAll('{username}', encoded).replaceAll('{urlMain}', platform.urlMain || '').replaceAll('{urlSubpath}', '');
            try {
                const url = new URL(result);
                if (!['http:','https:'].includes(url.protocol) || url.username || url.password) return '';
                return url.href;
            } catch (_) { return ''; }
        }
        function publicProfileRenderCards(items) {
            if (!publicProfileResultsEl) return;
            publicProfileResultsEl.replaceChildren();
            if (!items.length) {
                const empty=document.createElement('div'); empty.className='ddg-result-card';
                const p=document.createElement('p'); p.className='ddg-result-snippet'; p.textContent='No search links generated.'; empty.appendChild(p); publicProfileResultsEl.appendChild(empty); return;
            }
            const totalPages = Math.max(1, Math.ceil(items.length / PUBLIC_PROFILE_RESULTS_PAGE_SIZE));
            publicProfileResultsPage = Math.min(Math.max(0, publicProfileResultsPage), totalPages-1);
            const startIndex = publicProfileResultsPage * PUBLIC_PROFILE_RESULTS_PAGE_SIZE;
            const pageItems = items.slice(startIndex, startIndex + PUBLIC_PROFILE_RESULTS_PAGE_SIZE);
            const toolbar=document.createElement('div'); toolbar.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
            const info=document.createElement('span'); info.className='ddg-result-snippet'; info.textContent=`Showing ${startIndex+1}–${startIndex+pageItems.length} of ${items.length.toLocaleString()} selected public-site search links. Each link must be reviewed manually.`;
            const controls=document.createElement('div'); controls.style.cssText='display:flex;gap:6px;';
            const prev=document.createElement('button'); prev.type='button'; prev.className='spikey-close-btn'; prev.textContent='Previous'; prev.disabled=publicProfileResultsPage===0;
            prev.addEventListener('click',()=>{publicProfileResultsPage--;publicProfileRenderCards(items);});
            const next=document.createElement('button'); next.type='button'; next.className='spikey-close-btn'; next.textContent='Next'; next.disabled=publicProfileResultsPage>=totalPages-1;
            next.addEventListener('click',()=>{publicProfileResultsPage++;publicProfileRenderCards(items);});
            controls.append(prev,next); toolbar.append(info,controls); publicProfileResultsEl.appendChild(toolbar);
            pageItems.forEach(item => {
                const card=document.createElement('div'); card.className='ddg-result-card';
                const title=document.createElement('div'); title.style.cssText='display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;';
                const name=document.createElement('strong'); name.textContent=item.label; name.style.cssText='color:#faf5ff;font-size:12px;';
                const tag=document.createElement('span'); tag.className=item.nameMatchMode?'sf-badge-pill warn':'dashboard-tag'; tag.textContent=item.nameMatchMode?'SAME-NAME SEARCH LEAD · UNVERIFIED':(item.profileUrl?'Direct profile URL pattern + search links · unverified':'Search links · account not verified');
                title.append(name,tag);
                const query=document.createElement('p'); query.className='ddg-result-snippet'; query.style.cssText='margin:7px 0 9px;font-size:10.5px;'; query.textContent=item.nameMatchMode ? `${item.query} · Name matches are leads only, not identity confirmation.` : item.query;
                const links=document.createElement('div'); links.style.cssText='display:flex;flex-wrap:wrap;gap:7px;';
                Object.entries(item.urls).forEach(([engine,href]) => {
                    const a=document.createElement('button'); a.type='button'; a.className='spikey-close-btn'; a.textContent=`View ${engine} results`;
                    a.addEventListener('click', () => openLive(href, { title: `${engine} results · ${item.label}`, snippet: `Search query: ${item.query}. These are public search-engine results and may be stale or unrelated. A matching handle is not proof of account ownership.`, query: item.query, source: `${engine} public index` }));
                    links.appendChild(a);
                });
                if (item.profileUrl) {
                    const direct=document.createElement('button'); direct.type='button'; direct.className='spikey-close-btn'; direct.textContent='Open direct profile URL';
                    direct.addEventListener('click',()=>openLive(item.profileUrl,{title:`${item.label} profile URL`,snippet:'Generated from a public site directory URL pattern. The account may not exist; this link is unverified.',source:'Public profile URL template'}));
                    links.appendChild(direct);
                }
                card.append(title,query,links); publicProfileResultsEl.appendChild(card);
            });
            if (totalPages > 1) {
                const footer=document.createElement('div'); footer.className='ddg-result-snippet'; footer.style.textAlign='right'; footer.textContent=`Page ${publicProfileResultsPage+1} of ${totalPages}`; publicProfileResultsEl.appendChild(footer);
            }
        }
        function runPublicProfileSearch() {
            if (!publicProfileAuthorizedCheck?.checked) {
                publicProfileSetStatus('Please confirm this is your identity or you have permission to review its public online presence.'); return;
            }
            let term = String(publicProfileQueryInput?.value || '').trim().replace(/^@/, '');
            if (term.length < 2 || term.length > 80) { publicProfileSetStatus('Enter a name or username between 2 and 80 characters.'); return; }
            if (/@/.test(term) || /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(term)) {
                publicProfileSetStatus('Use a public display name or username here, not an email address. Published email addresses can be found with the website email scan above.'); return;
            }
            if (/[\u0000-\u001f\u007f]/.test(term)) { publicProfileSetStatus('The search text contains unsupported control characters.'); return; }
            term = term.replace(/\s+/g, ' ');
            let customDomain='';
            try { customDomain=normalizePublicProfileDomain(publicProfileCustomDomainInput?.value); }
            catch (error) { publicProfileSetStatus(error.message); return; }
            const selected = publicProfilePlatforms.filter(platform=>publicProfileSelectedIds.has(platform.id));
            if (!selected.length && !customDomain) { publicProfileSetStatus('Choose at least one public platform or add a custom app/domain.'); return; }
            const expression = `"${term.replace(/"/g,'')}"`;
            const nameMatchMode = Boolean(publicProfileNameMatchCheck?.checked || /\s/.test(term));
            publicProfileSearchQueries = selected.map(platform => {
                const domains = (platform.domains || []).filter(Boolean).slice(0,3);
                const query = domains.length ? `${domains.map(domain=>`site:${domain}`).join(' OR ')} ${expression}` : expression;
                return { id:platform.id, label:platform.label, query, urls:publicProfileBuildSearchUrls(query), profileUrl:nameMatchMode ? '' : publicProfileBuildDirectProfileUrl(platform,term), domains, nameMatchMode, candidateClass:nameMatchMode ? 'same-name search lead · unverified' : 'username search · unverified' };
            });
            if (customDomain) {
                const query=`site:${customDomain} ${expression}`;
                publicProfileSearchQueries.push({ id:'custom', label:`Custom app · ${customDomain}`, query, urls:publicProfileBuildSearchUrls(query), profileUrl:'', nameMatchMode, candidateClass:nameMatchMode ? 'same-name search lead · unverified' : 'custom-domain search · unverified' });
            }
            publicProfileResultsPage = 0;
            publicProfileSearchReport = [
                'Public Profile Search — public search-engine and profile URL links',
                `Search term: ${term}`,
                `Generated: ${new Date().toISOString()}`,
                `Selected platforms: ${publicProfileSearchQueries.length}`,
                'Scope: public search-engine indexes and generated public profile URLs only. No account registration, login, recovery, private APIs, or automated mass profile checks were queried.',
                nameMatchMode ? 'Candidate flag: exact-name search results are marked as possible same-name candidates only. Shared names do not establish identity or account ownership.' : 'Important: search results and generated profile URLs are unverified leads. A same-username string alone does not establish that accounts belong to the same person.',
                ...publicProfileSearchQueries.map(item=>`${item.label}: ${item.query}${item.profileUrl ? '\nDirect profile URL: '+item.profileUrl : ''}`)
            ].join('\n');
            publicProfileRenderCards(publicProfileSearchQueries);
            [publicProfileCopyBtn,publicProfileAskAiBtn,publicProfileExportJsonBtn,publicProfileExportMdBtn].forEach(btn=>{if(btn)btn.disabled=false;});
            publicProfileSetStatus(`${publicProfileSearchQueries.length.toLocaleString()} public search link sets generated from ${publicProfileSelectedIds.size.toLocaleString()} selected sites for “${term}”. ${nameMatchMode ? 'Possible same-name results are flagged as low-confidence candidates; verify manually.' : 'Open and review the results manually.'} Accounts are not automatically verified.`);
        }
        publicProfileSearchBtn?.addEventListener('click', runPublicProfileSearch);
        publicProfileQueryInput?.addEventListener('keydown', event => { if (event.key==='Enter') runPublicProfileSearch(); });
        publicProfileCopyBtn?.addEventListener('click', async () => {
            const text=publicProfileSearchQueries.map(item=>`${item.label}\nFlag: ${item.candidateClass || 'unverified lead'}\n${item.query}\nDirect profile: ${item.profileUrl || 'not generated for name search'}\nGoogle: ${item.urls.Google}\nBing: ${item.urls.Bing}\nDuckDuckGo: ${item.urls.DuckDuckGo}`).join('\n\n');
            try { await navigator.clipboard.writeText(text); publicProfileCopyBtn.textContent='Copied'; }
            catch (_) { publicProfileCopyBtn.textContent='Clipboard unavailable'; }
            setTimeout(()=>{publicProfileCopyBtn.textContent='Copy search queries';},1400);
        });
        publicProfileAskAiBtn?.addEventListener('click',()=>sendContextToSpikeyAI('Public Profile Search',publicProfileSearchReport));
        publicProfileExportJsonBtn?.addEventListener('click',()=>exportDossier('Public Profile Search',publicProfileSearchReport,'json',{searches:publicProfileSearchQueries}));
        publicProfileExportMdBtn?.addEventListener('click',()=>exportDossier('Public Profile Search',publicProfileSearchReport,'md',{searches:publicProfileSearchQueries}));

        // ── Authorized full username presence scan (local Maigret API) ──
        // The local Python service uses Maigret's detection rules with profile
        // parsing disabled. Only found/not-found/unknown and public profile URLs
        // are returned; no bio, DOB, age, account age, recursive IDs or PII.
        const publicProfileFullScanBtn = document.getElementById('publicProfileFullScanBtn');
        const publicProfileFullScanApiStatus = document.getElementById('publicProfileFullScanApiStatus');
        const publicProfileFullScanStatus = document.getElementById('publicProfileFullScanStatus');
        const publicProfileFullScanSummary = document.getElementById('publicProfileFullScanSummary');
        const publicProfileFullScanResultsEl = document.getElementById('publicProfileFullScanResults');
        const publicProfileFullScanExportBtn = document.getElementById('publicProfileFullScanExportBtn');
        const publicProfileFullScanAskAiBtn = document.getElementById('publicProfileFullScanAskAiBtn');
        const publicProfileFullScanApiRefreshBtn = document.getElementById('publicProfileFullScanApiRefreshBtn');
        const publicProfileFullScanApiDocsBtn = document.getElementById('publicProfileFullScanApiDocsBtn');
        let publicProfileFullScanResult = null;
        let publicProfileFullScanPage = 0;
        const PUBLIC_PROFILE_FULL_SCAN_PAGE_SIZE = 60;
        let publicProfileFullScanBusy = false;

        const localScannerClient = createLocalScannerClient();

        function publicProfileScanStatusText(message) {
            if (publicProfileFullScanStatus) publicProfileFullScanStatus.textContent = message;
        }
        function publicProfileScanMetric(label, value) {
            const item = document.createElement('div');
            item.className = 'dashboard-tag';
            item.textContent = `${label}: ${Number(value || 0).toLocaleString()}`;
            publicProfileFullScanSummary?.appendChild(item);
        }
        async function checkPublicProfileScannerBackend() {
            if (!publicProfileFullScanBtn) return;
            try {
                const info = await localScannerClient.health();
                if (info.ready) {
                    publicProfileFullScanBtn.disabled = false;
                    publicProfileFullScanBtn.textContent = 'Scan all active sites';
                    if (publicProfileFullScanApiStatus) publicProfileFullScanApiStatus.textContent = `${Number(info.active_sites || 0).toLocaleString()} active checks · ${Number(info.database_entries || 0).toLocaleString()} directory entries · Maigret ${info.maigret_version || 'ready'}`;
                } else {
                    publicProfileFullScanBtn.disabled = true;
                    publicProfileFullScanBtn.textContent = 'Local scanner unavailable';
                    if (publicProfileFullScanApiStatus) publicProfileFullScanApiStatus.textContent = info.error || 'Maigret database could not be loaded. Restart the launcher with internet access.';
                }
            } catch (error) {
                publicProfileFullScanBtn.disabled = true;
                publicProfileFullScanBtn.textContent = 'Scanner API not connected';
                if (publicProfileFullScanApiStatus) publicProfileFullScanApiStatus.textContent = error?.message || 'Not connected · run python3 backend.py from the six-file project folder.';
            }
        }
        publicProfileFullScanApiRefreshBtn?.addEventListener('click', async () => {
            publicProfileFullScanApiRefreshBtn.disabled = true;
            publicProfileFullScanApiRefreshBtn.textContent = 'Checking…';
            try { await checkPublicProfileScannerBackend(); }
            finally { publicProfileFullScanApiRefreshBtn.disabled = false; publicProfileFullScanApiRefreshBtn.textContent = '↻ Check API'; }
        });
        publicProfileFullScanApiDocsBtn?.addEventListener('click', () => {
            const docsUrl = new URL('/api/docs', window.location.origin);
            window.open(docsUrl.href, '_blank', 'noopener,noreferrer');
        });
        function renderPublicProfileFullScanResults() {
            if (!publicProfileFullScanResultsEl) return;
            publicProfileFullScanResultsEl.replaceChildren();
            const found = publicProfileFullScanResult?.found || [];
            if (!found.length) {
                const p = document.createElement('p'); p.className = 'ddg-result-snippet';
                p.textContent = 'No public profile presence candidates were confirmed by the site rules. Unknown/unavailable checks are listed separately in the summary.';
                publicProfileFullScanResultsEl.appendChild(p);
                return;
            }
            const pages = Math.max(1, Math.ceil(found.length / PUBLIC_PROFILE_FULL_SCAN_PAGE_SIZE));
            publicProfileFullScanPage = Math.max(0, Math.min(publicProfileFullScanPage, pages - 1));
            const from = publicProfileFullScanPage * PUBLIC_PROFILE_FULL_SCAN_PAGE_SIZE;
            const visible = found.slice(from, from + PUBLIC_PROFILE_FULL_SCAN_PAGE_SIZE);
            const toolbar = document.createElement('div');
            toolbar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;';
            const count = document.createElement('span'); count.className = 'ddg-result-snippet';
            count.textContent = `Flagged public profile candidates ${from + 1}–${from + visible.length} of ${found.length.toLocaleString()}.`;
            const controls = document.createElement('div'); controls.style.cssText = 'display:flex;gap:6px;';
            const prev = document.createElement('button'); prev.type='button'; prev.className='spikey-close-btn'; prev.textContent='Previous'; prev.disabled=publicProfileFullScanPage===0;
            prev.addEventListener('click',()=>{publicProfileFullScanPage--;renderPublicProfileFullScanResults();});
            const next = document.createElement('button'); next.type='button'; next.className='spikey-close-btn'; next.textContent='Next'; next.disabled=publicProfileFullScanPage>=pages-1;
            next.addEventListener('click',()=>{publicProfileFullScanPage++;renderPublicProfileFullScanResults();});
            controls.append(prev,next); toolbar.append(count,controls); publicProfileFullScanResultsEl.appendChild(toolbar);
            visible.forEach(item => {
                const card = document.createElement('div'); card.className='ddg-result-card';
                const head = document.createElement('div'); head.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
                const name = document.createElement('strong'); name.textContent = item.site; name.style.color='#faf5ff';
                const badge = document.createElement('span'); badge.className='sf-badge-pill ok'; badge.textContent='PUBLIC PROFILE CANDIDATE';
                head.append(name,badge);
                const link = document.createElement('a'); link.href=item.url; link.target='_blank'; link.rel='noopener noreferrer'; link.textContent=item.url; link.style.cssText='display:block;color:#d8b4fe;font-size:11px;overflow-wrap:anywhere;margin-top:6px;';
                const note = document.createElement('p'); note.className='ddg-result-snippet'; note.style.margin='6px 0 0';
                note.textContent=`Maigret site-specific presence rule matched${item.http_status ? ` · HTTP ${item.http_status}` : ''}. This verifies only a likely public profile at this URL, not who controls it.`;
                card.append(head,link,note); publicProfileFullScanResultsEl.appendChild(card);
            });
        }
        function finishPublicProfileFullScan(data) {
            publicProfileFullScanResult = data;
            publicProfileFullScanPage = 0;
            if (publicProfileFullScanSummary) publicProfileFullScanSummary.replaceChildren();
            publicProfileScanMetric('Checked', data.checked);
            publicProfileScanMetric('Found', (data.found || []).length);
            publicProfileScanMetric('Not found', data.not_found);
            publicProfileScanMetric('Unknown / blocked', data.unknown);
            publicProfileScanMetric('Active sites', data.total);
            publicProfileFullScanStatus.textContent = `Scan complete for “${data.username}”. ${Number((data.found || []).length).toLocaleString()} public profile candidate(s) matched site-specific presence rules. “Not found” and “unknown” are not proof that no account exists.`;
            renderPublicProfileFullScanResults();
            if (publicProfileFullScanExportBtn) publicProfileFullScanExportBtn.disabled = false;
            if (publicProfileFullScanAskAiBtn) publicProfileFullScanAskAiBtn.disabled = !(data.found || []).length;
        }
        async function runPublicProfileFullScan() {
            if (publicProfileFullScanBusy) return;
            if (!publicProfileAuthorizedCheck?.checked) {
                publicProfileScanStatusText('Confirm that this is your own username or that you have the account owner’s permission.');
                return;
            }
            const username = String(publicProfileQueryInput?.value || '').trim().replace(/^@/, '');
            if (!/^[a-zA-Z0-9._-]{2,64}$/.test(username)) {
                publicProfileScanStatusText('Enter one username (2–64 letters, numbers, dots, underscores or hyphens). Use Generate public searches for a full name or phrase.');
                return;
            }
            publicProfileFullScanBusy = true;
            publicProfileFullScanBtn.disabled = true;
            publicProfileFullScanBtn.textContent = 'Starting scan…';
            if (publicProfileFullScanSummary) publicProfileFullScanSummary.replaceChildren();
            if (publicProfileFullScanResultsEl) publicProfileFullScanResultsEl.replaceChildren();
            if (publicProfileFullScanExportBtn) publicProfileFullScanExportBtn.disabled = true;
            if (publicProfileFullScanAskAiBtn) publicProfileFullScanAskAiBtn.disabled = true;
            publicProfileFullScanResult = null;
            try {
                const startData = await localScannerClient.start(username, { authorized: true });
                const jobId = startData.job_id;
                if (!jobId) throw new Error('Local scanner did not return a job ID. Restart the launcher and retry.');
                publicProfileFullScanBtn.textContent = 'Scanning…';
                let finished = false;
                while (!finished) {
                    await new Promise(resolve=>setTimeout(resolve,1500));
                    const state = await localScannerClient.status(jobId);
                    if (state.state === 'running') {
                        const checked = Number(state.checked || 0), total = Number(state.total || 0);
                        publicProfileScanStatusText(`Scanning “${username}” across active public-site checks… ${checked.toLocaleString()} / ${total.toLocaleString()} site checks completed · ${Number(state.found_so_far || 0).toLocaleString()} candidate(s) so far. Keep this tab open.`);
                    } else if (state.state === 'completed') {
                        finishPublicProfileFullScan(state.result || state);
                        finished = true;
                    } else if (state.state === 'error') {
                        throw new Error(state.error || 'The local scan failed.');
                    } else {
                        throw new Error('The local scanner returned an unknown job state.');
                    }
                }
            } catch (error) {
                publicProfileScanStatusText(`Full scan failed: ${error?.message || error}. Make sure you launched this page with run-void-linux-macos.sh and that the local scanner is ready.`);
            } finally {
                publicProfileFullScanBusy = false;
                await checkPublicProfileScannerBackend();
                if (publicProfileFullScanBtn && publicProfileFullScanBtn.disabled === false) publicProfileFullScanBtn.textContent = 'Scan all active sites';
            }
        }
        publicProfileFullScanBtn?.addEventListener('click', runPublicProfileFullScan);
        publicProfileFullScanExportBtn?.addEventListener('click', () => {
            if (!publicProfileFullScanResult) return;
            const payload = { schema:'void-public-account-presence-scan/v1', scanned_at:new Date().toISOString(), source:'Local Maigret engine', scope:'Public username-presence checks only; profile parsing disabled.', ...publicProfileFullScanResult };
            const blob = new Blob([JSON.stringify(payload,null,2)], {type:'application/json'});
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href=url; a.download=`void-public-scan-${String(payload.username || 'username').replace(/[^a-z0-9._-]/gi,'_')}.json`;
            document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
        });
        publicProfileFullScanAskAiBtn?.addEventListener('click', () => {
            if (!publicProfileFullScanResult) return;
            const report = [
                'Authorized public username presence scan',
                `Username: ${publicProfileFullScanResult.username}`,
                `Active sites checked: ${publicProfileFullScanResult.checked}/${publicProfileFullScanResult.total}`,
                `Public profile candidates: ${(publicProfileFullScanResult.found || []).length}`,
                `Not found: ${publicProfileFullScanResult.not_found}`,
                `Unknown / blocked: ${publicProfileFullScanResult.unknown}`,
                'Profile parsing was disabled. Do not infer that same usernames belong to one person. Review only the public URLs and site-rule evidence below.',
                ...(publicProfileFullScanResult.found || []).map(item=>`${item.site}: ${item.url} — Maigret presence rule matched`)
            ].join('\n');
            sendContextToSpikeyAI('Public username scan results', report);
        });
        checkPublicProfileScannerBackend();

        // ─── Resize & Main Three.js Render Loop ──────────────────────────
        let resizeTimeout;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimeout);
            resizeTimeout = setTimeout(() => {
                camera.aspect = window.innerWidth / window.innerHeight;
                camera.updateProjectionMatrix();
                renderer.setSize(window.innerWidth, window.innerHeight);
                composer.setSize(window.innerWidth, window.innerHeight);
                bloomPass.resolution.set(window.innerWidth, window.innerHeight);
                lensingPass.uniforms.aspectRatio.value = window.innerWidth / window.innerHeight;
                renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
            }, 150);
        });

        const clock = new THREE.Clock();
        let elapsedTime = 0;
        const blackHoleScreenPosVec3 = new THREE.Vector3();

        function animate() {
            requestAnimationFrame(animate);
            const deltaTime = clock.getDelta();
            elapsedTime += deltaTime;

            diskMaterial.uniforms.uTime.value = elapsedTime;
            starMaterial.uniforms.uTime.value = elapsedTime;
            eventHorizonMat.uniforms.uTime.value = elapsedTime;
            eventHorizonMat.uniforms.uCameraPosition.value.copy(camera.position);

            blackHoleMesh.getWorldPosition(blackHoleScreenPosVec3).project(camera);
            lensingPass.uniforms.blackHoleScreenPos.value.set(
                (blackHoleScreenPosVec3.x + 1) / 2,
                (blackHoleScreenPosVec3.y + 1) / 2
            );

            controls.update();

            stars.rotation.y += deltaTime * 0.003;
            stars.rotation.x += deltaTime * 0.001;

            accretionDisk.rotation.z += deltaTime * 0.005;

            composer.render(deltaTime);
        }

        animate();
    