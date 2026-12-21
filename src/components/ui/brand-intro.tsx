import { useEffect } from 'react';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';

const logos = [
  { src: '/logo-eleva-truck-crop.png', alt: 'Eleva Truck', side: -1 },
  { src: '/logo-safe-truck-crop.png', alt: 'Safe Truck', side: 1 },
] as const;

const ease = [0.22, 1, 0.36, 1] as const;
const ARRIVE = 1.4; // segundos até as duas logos se encontrarem

/**
 * Abertura da tela de login: as duas logos entram orbitando o portal por lados opostos,
 * se encontram, são ligadas por um feixe de luz e depois flutuam com tilt 3D pelo mouse.
 */
export function BrandIntro() {
  // Celular/APK: animações infinitas estouram a memória gráfica do WebView (tela pisca), então fica tudo parado.
  const reduce = useReducedMotion() || window.matchMedia('(max-width: 1023px)').matches;
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rotateY = useSpring(useTransform(mx, [-1, 1], [-10, 10]), { stiffness: 80, damping: 18 });
  const rotateX = useSpring(useTransform(my, [-1, 1], [8, -8]), { stiffness: 80, damping: 18 });

  useEffect(() => {
    if (reduce) return;
    const onMove = (e: PointerEvent) => {
      mx.set((e.clientX / window.innerWidth) * 2 - 1);
      my.set((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [reduce, mx, my]);

  return (
    <div className="flex flex-col items-center text-center">
      <motion.div className="brand-stage" style={{ rotateX, rotateY }}>
        {/* Feixe que liga as duas marcas */}
        <motion.div
          className="brand-beam"
          initial={reduce ? false : { scaleX: 0, opacity: 0 }}
          animate={{ scaleX: 1, opacity: 1 }}
          transition={{ delay: ARRIVE, duration: 0.7, ease }}
        />

        {/* Núcleo pulsante no ponto de encontro */}
        <motion.div
          className="brand-core"
          initial={reduce ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: ARRIVE + 0.2, type: 'spring', stiffness: 260, damping: 14 }}
        >
          {!reduce &&
            [0, 1].map((i) => (
              <motion.span
                key={i}
                className="brand-core-wave"
                animate={{ scale: [1, 4.5], opacity: [0.7, 0] }}
                transition={{ duration: 2.4, repeat: Infinity, delay: ARRIVE + 0.4 + i * 1.2, ease: 'easeOut' }}
              />
            ))}
        </motion.div>

        {logos.map(({ src, alt, side }, i) => (
          // Container gira em volta do centro do palco; a logo contra-gira para ficar de pé.
          <motion.div
            key={alt}
            className="absolute inset-0"
            initial={reduce ? false : { rotate: side * 160 }}
            animate={{ rotate: 0 }}
            transition={{ duration: ARRIVE, ease }}
          >
            <div className={`brand-slot ${side < 0 ? 'brand-slot-left' : 'brand-slot-right'}`}>
              <motion.div
                initial={reduce ? false : { rotate: side * -160, scale: 0.4, opacity: 0 }}
                animate={{ rotate: 0, scale: 1, opacity: 1 }}
                transition={{ duration: ARRIVE, ease }}
              >
                <motion.div
                  animate={reduce ? undefined : { y: [0, -10, 0] }}
                  transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut', delay: ARRIVE + i * 1.3 }}
                  whileHover={{ scale: 1.06 }}
                  className="brand-plate-frame"
                >
                  {/* Luz correndo pela borda */}
                  <motion.span
                    className="brand-plate-glint"
                    animate={reduce ? undefined : { rotate: 360 }}
                    transition={{ duration: 6, repeat: Infinity, ease: 'linear', delay: i * 3 }}
                  />
                  <div className="brand-plate">
                    <img src={src} alt={alt} draggable={false} />
                  </div>
                </motion.div>
              </motion.div>
            </div>
          </motion.div>
        ))}
      </motion.div>

    </div>
  );
}
