import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

const ringSizes = [300, 372, 452, 542, 644, 758, 884, 1000];

type ProSignInAnimationProps = {
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
};

/** Moldura animada (portal de anéis + brilho com parallax) para telas de autenticação. */
export function ProSignInAnimation({ header, footer, children }: ProSignInAnimationProps) {
  const portalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const portal = portalRef.current;
    // Celular/APK: sem parallax (redesenhar os anéis a cada quadro faz a tela piscar no WebView).
    if (!portal || window.matchMedia('(prefers-reduced-motion: reduce), (max-width: 1023px)').matches) return;

    let frame = 0;
    let px = 0;
    let py = 0;
    let targetX = 0;
    let targetY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      targetX = (event.clientX / window.innerWidth) * 2 - 1;
      targetY = (event.clientY / window.innerHeight) * 2 - 1;
    };

    const animate = () => {
      px += (targetX - px) * 0.05;
      py += (targetY - py) * 0.05;
      portal.style.setProperty('--tx', `${px * -14}px`);
      portal.style.setProperty('--ty', `${py * -10}px`);
      frame = requestAnimationFrame(animate);
    };

    window.addEventListener('pointermove', handlePointerMove);
    frame = requestAnimationFrame(animate);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div ref={portalRef} className="floo-signin">
      <div className="glow" />

      <svg className="rings" viewBox="0 0 2000 2000" aria-hidden="true">
        <defs>
          <linearGradient
            id="floo-arc-gradient"
            gradientUnits="userSpaceOnUse"
            x1="300"
            y1="300"
            x2="1700"
            y2="1700"
          >
            <stop stopColor="#02EEFF" />
            <stop offset=".55" stopColor="#7FA0FF" />
            <stop offset="1" stopColor="#4B64BF" />
          </linearGradient>
        </defs>

        <circle className="wave" cx="1000" cy="1000" r="300" />
        <circle className="wave wave-b" cx="1000" cy="1000" r="300" />

        {ringSizes.map((radius, index) => {
          const length = 9 + (index % 3) * 5;
          return (
            <Fragment key={radius}>
              <circle className="base" cx="1000" cy="1000" r={radius} />
              <circle
                className={`arc ${index % 2 ? 'reverse' : ''}`}
                cx="1000"
                cy="1000"
                r={radius}
                pathLength="100"
                strokeDasharray={`${length} ${100 - length}`}
                style={
                  {
                    '--duration': `${38 + index * 12}s`,
                    animationDelay: `${-index * 7.3}s`,
                  } as CSSProperties
                }
              />
            </Fragment>
          );
        })}
      </svg>

      {header && <header className="top">{header}</header>}
      <main className="col">{children}</main>
      {footer && <footer className="foot">{footer}</footer>}
    </div>
  );
}
