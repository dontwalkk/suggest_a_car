import { useRef, useState } from "react";

export default function DrivingGamePage({ onExit }) {
  const containerRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const searchParams = new URLSearchParams(window.location.search);
  const hashQuery = window.location.hash.split("?")[1] || "";
  const hashParams = new URLSearchParams(hashQuery);
  const room = searchParams.get("room") || hashParams.get("room");
  const car = searchParams.get("car") || hashParams.get("car");
  const queryParts = [];
  if (room) queryParts.push(`room=${encodeURIComponent(room)}`);
  if (car) queryParts.push(`car=${encodeURIComponent(car)}`);
  const gameSrc = queryParts.length > 0 ? `/game/?${queryParts.join("&")}` : "/game/";

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  return (
    <section
      ref={containerRef}
      className="relative w-full h-[calc(100vh-4rem)] bg-[#070b14] overflow-hidden"
    >
      <iframe
        title="Apex Horizon Online — 3D Multiplayer Driving Game"
        src={gameSrc}
        className="w-full h-full border-0 block"
        allow="autoplay; fullscreen"
      />

      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#0b0f19]/80 backdrop-blur-md border border-white/15 shadow-lg">
        <button
          type="button"
          onClick={onExit}
          className="text-xs font-semibold text-white/80 hover:text-white px-2.5 py-1 rounded-full hover:bg-white/10 transition-colors cursor-pointer bg-transparent border-none"
        >
          ← Back to CarSuggest
        </button>
        <span className="text-white/20">|</span>
        <button
          type="button"
          onClick={toggleFullscreen}
          className="text-xs font-semibold text-cyan-300 hover:text-cyan-200 px-2.5 py-1 rounded-full hover:bg-white/10 transition-colors cursor-pointer bg-transparent border-none"
        >
          {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
        </button>
      </div>
    </section>
  );
}

