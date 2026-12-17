import { PAGE_W, PAGE_H, MM_PER_PX, pictureItems } from './booklet.js';
import { PdfWriter, PT_PER_MM, ITEM_RESOURCES, itemsPdf, num } from './pdfWriter.js';

/**
 * Booklet as a vector PDF, to print or to read on screen.
 */

/// to print on both sides of A4 sheets: one landscape page per side, with the pages
/// of the booklet in the order that the stacked and folded sheets need
export function exportPrintPdf(booklet, graph) {
	const pdf = new PdfWriter();
	const k = PT_PER_MM;
	const sides = booklet.printedSides();
	sides.forEach((pages, i) => {
		const content = pages.map((page, half) => pageContent(booklet, graph, page, half * PAGE_W));
		// turned on the long edge, the back of a landscape sheet comes out upside down
		const turned = i % 2 === 1 && booklet.flip === 'long';
		if (turned) content.unshift(`-1 0 0 -1 ${num(2 * PAGE_W * k)} ${num(PAGE_H * k)} cm`);
		pdf.addPage(2 * PAGE_W, PAGE_H, content.join('\n'), ITEM_RESOURCES);
	});
	// print dialogs that read it propose the right settings
	const duplex = booklet.flip === 'long' ? 'DuplexFlipLongEdge' : 'DuplexFlipShortEdge';
	return { pdf: pdf.finish(` /ViewerPreferences << /PrintScaling /None /Duplex /${duplex} >>`), sheets: sides.length / 2 };
}

/// to read on screen: the pages in order, one per PDF page
export function exportScreenPdf(booklet, graph) {
	const pdf = new PdfWriter();
	for (let page = 0; page < booklet.pages; ++page)
		pdf.addPage(PAGE_W, PAGE_H, pageContent(booklet, graph, page), ITEM_RESOURCES);
	return { pdf: pdf.finish(), pages: booklet.pages };
}

/// a single page (the cover page), at its own size
export function exportPagePdf(booklet, graph, page = 0) {
	const pdf = new PdfWriter();
	pdf.addPage(booklet.width, booklet.height, pageContent(booklet, graph, page), ITEM_RESOURCES);
	return pdf.finish(' /ViewerPreferences << /PrintScaling /None >>');
}

/// a page of the booklet, `left` mm from the left side of the PDF page
function pageContent(booklet, graph, page, left = 0) {
	const k = PT_PER_MM;
	return [
		// mm from the top left corner of the page, y down; nothing goes out of the page
		`q ${num(k)} 0 0 ${num(-k)} ${num(left * k)} ${num(booklet.height * k)} cm 0 0 ${booklet.width} ${booklet.height} re W n`,
		...booklet.onPage(page).map(p => pictureContent(p, graph)),
		itemsPdf(booklet.pageItems(page)),
		'Q',
	].join('\n');
}

function pictureContent(picture, graph) {
	const { x, y, w, h } = picture;
	const { faces, clip, labels } = pictureItems(graph, picture, w / MM_PER_PX, h / MM_PER_PX);
	return [
		`q ${num(MM_PER_PX * 1000)} 0 0 ${num(MM_PER_PX * 1000)} ${num(x)} ${num(y)} cm 0.001 0 0 0.001 0 0 cm`, // num() keeps 3 decimals
		'q', clip ? `${clip.map(num).join(' ')} re W n` : '', itemsPdf(faces), 'Q',
		itemsPdf(labels), 'Q',
	].join('\n');
}
