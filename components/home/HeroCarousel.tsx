"use client";

// Carrusel principal de la portada: fotografías ilustrativas a sangre, transición suave,
// reproducción automática que se puede pausar y controles accesibles.

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { DEMO, type DemoImage } from "../demo/images.ts";
import { DemoBadge } from "../ui/kit.tsx";
import { Icon } from "../ui/icons.tsx";

type Slide = { id: string; label: string; title: string; text: string; href: string; cta: string; image: DemoImage; focus: string };

const SLIDES: Slide[] = [
  { id: "sustitucion", label: "Sustitución de personajes", title: "Cambia quién protagoniza la escena", text: "Sustituye a una persona por tu personaje y conserva sus gestos, la luz y el movimiento.", href: "/sustituir-personajes", cta: "Sustituir personajes", image: DEMO.sustitucionRetrato, focus: "50% 28%" },
  { id: "movimiento", label: "Transferencia de movimiento", title: "Dale a tu personaje cualquier baile", text: "Copia el movimiento de un vídeo y aplícalo a la persona de tu foto.", href: "/control-movimiento", cta: "Controlar movimiento", image: DEMO.movimientoBreakdance, focus: "60% 40%" },
  { id: "video", label: "Generación de vídeo", title: "Escribe una escena y mírala moverse", text: "Convierte una descripción o una imagen en un plano de vídeo.", href: "/crear-video", cta: "Crear vídeo", image: DEMO.videoCalleNeon, focus: "50% 55%" },
  { id: "transformacion", label: "Transformación de imágenes", title: "Reinventa una foto en segundos", text: "Cambia el estilo, la ropa o la luz sin perder a la persona.", href: "/editar-imagen", cta: "Editar imagen", image: DEMO.transformacionNeon, focus: "50% 22%" },
  { id: "escenario", label: "Cambio de escenario", title: "Lleva tu escena a otro lugar", text: "Sustituye el fondo de tu vídeo por el escenario que imagines.", href: "/editar-video?tool=video-background", cta: "Cambiar escenario", image: DEMO.escenarioNubes, focus: "50% 45%" },
  { id: "cine", label: "Generación cinematográfica", title: "Fotogramas con alma de cine", text: "Encuadres, luz y atmósfera de película creados en tu propio equipo.", href: "/crear-imagen", cta: "Crear imagen", image: DEMO.cineProyector, focus: "35% 50%" },
];

const DURATION_MS = 7000;

export function HeroCarousel() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hold, setHold] = useState(false); // pausa temporal mientras el puntero o el foco están dentro
  const regionId = useId();
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
  }, []);

  const go = (next: number) => setIndex((next + SLIDES.length) % SLIDES.length);
  const running = playing && !hold;

  return (
    <section
      ref={rootRef} className={`hero ${running ? "is-running" : "is-paused"}`}
      aria-roledescription="carrusel" aria-label="Lo que puedes crear con Nexusjutsu"
      onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={(e) => { if (!rootRef.current?.contains(e.relatedTarget as Node)) setHold(false); }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") { e.preventDefault(); go(index + 1); }
        if (e.key === "ArrowLeft") { e.preventDefault(); go(index - 1); }
      }}
    >
      <div className="hero-slides" id={regionId} aria-live={running ? "off" : "polite"}>
        {SLIDES.map((s, i) => (
          <div
            key={s.id} className={`hero-slide ${i === index ? "is-active" : ""}`} role="group" aria-roledescription="diapositiva"
            aria-label={`${i + 1} de ${SLIDES.length}: ${s.label}`} aria-hidden={i !== index} inert={i !== index}
          >
            <div className="hero-media">
              <img
                src={s.image.src} alt={s.image.alt} width={s.image.width} height={s.image.height}
                style={{ objectPosition: s.focus }} loading={i === 0 ? "eager" : "lazy"} fetchPriority={i === 0 ? "high" : "auto"} decoding="async"
              />
            </div>
            <div className="hero-copy">
              <p className="hero-kind">{s.label}</p>
              <h2 className="hero-title">{s.title}</h2>
              <p className="hero-text">{s.text}</p>
              <div className="hero-actions">
                <Link href={s.href} className="btn btn-primary btn-lg">{s.cta}<Icon name="arrowRight" size={20} /></Link>
              </div>
            </div>
            <DemoBadge image={s.image} />
          </div>
        ))}
      </div>

      <div className="hero-controls">
        <div className="hero-steps" role="group" aria-label="Elegir diapositiva" aria-controls={regionId}>
          {SLIDES.map((s, i) => (
            <button
              key={s.id} type="button" className={`hero-step ${i === index ? "is-active" : ""} ${i < index ? "is-done" : ""}`}
              aria-label={`Ver ${s.label}`} aria-current={i === index ? "true" : undefined} onClick={() => go(i)}
            >
              <span className="hero-step-label">{s.label}</span>
              <span className="hero-step-track" aria-hidden="true">
                <span
                  key={i === index ? `run-${index}` : "idle"} className="hero-step-fill"
                  style={{ animationDuration: `${DURATION_MS}ms` }}
                  onAnimationEnd={i === index ? () => go(index + 1) : undefined}
                />
              </span>
            </button>
          ))}
        </div>
        <div className="hero-buttons">
          <button type="button" className="hero-btn" onClick={() => go(index - 1)} aria-label="Diapositiva anterior"><Icon name="chevronLeft" /></button>
          <button
            type="button" className="hero-btn" onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pausar el carrusel" : "Reproducir el carrusel"}
          >
            <Icon name={playing ? "pause" : "play"} size={18} />
          </button>
          <button type="button" className="hero-btn" onClick={() => go(index + 1)} aria-label="Diapositiva siguiente"><Icon name="chevronRight" /></button>
        </div>
      </div>
    </section>
  );
}
