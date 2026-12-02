import { useCallback, useEffect, useState } from "react";
import { Landing } from "./components/Landing";
import { Workspace, type VideoSourceInfo } from "./components/Workspace";

/** Choose the sample format this browser can play (H.264 MP4 or VP9 WebM). */
function sampleUrl() {
  const v = document.createElement("video");
  const base = import.meta.env.BASE_URL;
  return v.canPlayType('video/mp4; codecs="avc1.42E01E"') ? `${base}sample.mp4` : `${base}sample.webm`;
}

export default function App() {
  const [source, setSource] = useState<VideoSourceInfo | null>(null);

  const openFile = useCallback((f: File) => {
    if (!f.type.startsWith("video/") && !/\.(mov|mp4|m4v|webm|mkv|avi)$/i.test(f.name)) {
      alert(`"${f.name}" doesn't look like a video file.`);
      return;
    }
    setSource((old) => {
      if (old?.url.startsWith("blob:")) URL.revokeObjectURL(old.url);
      return { url: URL.createObjectURL(f), name: f.name };
    });
  }, []);

  // ?sample in the URL opens the demo straight away (handy for sharing)
  useEffect(() => {
    if (new URLSearchParams(location.search).has("sample")) {
      setSource({ url: sampleUrl(), name: "sample-launch.mp4" });
    }
  }, []);

  if (!source) {
    return <Landing onFile={openFile} onSample={() => setSource({ url: sampleUrl(), name: "sample-launch.mp4" })} />;
  }
  return (
    <Workspace
      key={source.url}
      source={source}
      onOpenFile={openFile}
      onClose={() => {
        if (source.url.startsWith("blob:")) URL.revokeObjectURL(source.url);
        setSource(null);
      }}
    />
  );
}
