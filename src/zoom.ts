// Scroll to zoom and drag to move, for a preview.

export interface View {
	scale: number;
	// How far the middle has moved, in pixels.
	x: number;
	y: number;
}

const LARGEST = 20;

// Returns a function that shows the whole preview again.
export function enableZoom(area: HTMLElement, onChange: (view: View) => void): () => void {
	let view: View = { scale: 1, x: 0, y: 0 };
	const set = (next: View): void => {
		view = next.scale <= 1 ? { scale: 1, x: 0, y: 0 } : next;
		onChange(view);
	};

	area.addEventListener('wheel', (event) => {
		event.preventDefault();
		const box = area.getBoundingClientRect();
		const scale = Math.min(LARGEST, Math.max(1, view.scale * Math.exp(-event.deltaY / 400)));
		// Keeps the point under the pointer in place.
		const px = event.clientX - box.left - box.width / 2;
		const py = event.clientY - box.top - box.height / 2;
		const ratio = scale / view.scale;
		set({ scale, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio });
	}, { passive: false });

	area.addEventListener('pointermove', (event) => {
		if (event.buttons === 1 && view.scale > 1)
			set({ ...view, x: view.x + event.movementX, y: view.y + event.movementY });
	});

	return () => set({ scale: 1, x: 0, y: 0 });
}
