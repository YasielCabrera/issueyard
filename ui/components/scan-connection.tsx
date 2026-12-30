import { ScanQrCode } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  readConnectionLink,
  type ConnectionLink,
} from "../lib/connection-link.js";
import { driveText } from "../strings/drive.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog.js";

/** A device held in the hand, with a camera to point at another screen. */
const canScan = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(pointer: coarse)").matches &&
  !!(navigator as Partial<Navigator>).mediaDevices;

/**
 * Reads the QR code another device shows under "Sync on another device", in
 * place of typing its address. Renders nothing where there is no camera to
 * point.
 */
export function ScanConnection(props: {
  onLink: (link: ConnectionLink) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [offered] = useState(canScan);
  if (!offered) return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        <ScanQrCode aria-hidden />
        {driveText("drive.scan.open")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{driveText("drive.scan.title")}</DialogTitle>
            <DialogDescription>
              {driveText("drive.scan.body")}
            </DialogDescription>
          </DialogHeader>
          <Viewfinder
            onLink={(link) => {
              setOpen(false);
              props.onLink(link);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function Viewfinder(props: { onLink: (link: ConnectionLink) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<"camera" | "code">();
  const onLink = useRef(props.onLink);
  useEffect(() => {
    onLink.current = props.onLink;
  });

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    let live = true;
    let stop = () => {};
    void (async () => {
      const { frameLoop, QRCamera, QRCanvas } = await import("qr/dom.js");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "environment",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      const camera = new QRCamera(player, stream);
      if (!live) return camera.stop();
      const canvas = new QRCanvas();
      let reading = false;
      const cancel = frameLoop(() => {
        if (reading) return;
        reading = true;
        void camera
          // The camera's own pixels, cut to the square the viewfinder shows.
          .readFrame(canvas, true)
          .then((text) => {
            if (!live || typeof text !== "string") return;
            const link = readConnectionLink(text);
            if (!link) return setProblem("code");
            live = false;
            onLink.current(link);
          })
          .catch(() => undefined)
          .finally(() => {
            reading = false;
          });
      });
      stop = () => {
        cancel();
        camera.stop();
      };
    })().catch(() => {
      if (live) setProblem("camera");
    });
    return () => {
      live = false;
      stop();
    };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      {problem !== "camera" && (
        <video
          ref={video}
          muted
          playsInline
          aria-label={driveText("drive.scan.viewfinder")}
          className="aspect-square w-full rounded-lg bg-muted object-cover"
        />
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive-text">
          {driveText(
            problem === "camera"
              ? "drive.scan.noCamera"
              : "drive.scan.wrongCode",
          )}
        </p>
      )}
    </div>
  );
}
