import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { deckFromPptx, nearestFont, pptxTheme, readPptx } from './deckPptx';
import { DECK_THEMES } from './deckTypes';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
// A 1x1 PNG.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

function sp(ph: string | null, paras: string[], xfrm = '', extra = ''): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ''}</p:nvPr></p:nvSpPr><p:spPr>${xfrm}</p:spPr><p:txBody><a:bodyPr/>${paras.map((t) => `<a:p>${extra}<a:r><a:rPr lang="en-US" sz="4000"/><a:t>${t}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
}

function pptx(): Uint8Array {
  const slide1 = `<p:sld ${NS}><p:cSld><p:spTree>${sp('ctrTitle', ['Q4 &amp; beyond'])}${sp('subTitle', ['For the board'])}</p:spTree></p:cSld></p:sld>`;
  const slide2 = `<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="101820"/></a:solidFill></p:bgPr></p:bg><p:spTree>${sp('title', ['What we learned'])}${sp(null, ['Faster', 'Simpler', 'Cheaper'], '<a:xfrm><a:off x="1219200" y="1714500"/><a:ext cx="6096000" cy="3429000"/></a:xfrm>', '<a:pPr algn="ctr"/>')}<p:pic><p:nvPicPr><p:cNvPr id="4" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="6096000" y="0"/><a:ext cx="6096000" cy="6858000"/></a:xfrm></p:spPr></p:pic><p:sp><p:nvSpPr><p:cNvPr id="9" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:p><a:r><a:t>2</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const notes2 = `<p:notes ${NS}><p:cSld><p:spTree>${sp('sldImg', [])}${sp('body', ['Pause here.', 'Then the numbers.'])}</p:spTree></p:cSld></p:notes>`;
  const theme = `<a:theme ${NS} name="Brand"><a:themeElements><a:clrScheme name="Brand"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="E4002B"/></a:accent1><a:accent2><a:srgbClr val="0072CE"/></a:accent2></a:clrScheme><a:fontScheme name="f"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
  return zipSync({
    'ppt/presentation.xml': strToU8(`<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships><Relationship Id="rId1" Type="${REL}/theme" Target="theme/theme1.xml"/><Relationship Id="rId2" Type="${REL}/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="${REL}/slide" Target="slides/slide2.xml"/></Relationships>`),
    'ppt/theme/theme1.xml': strToU8(theme),
    'ppt/slides/slide1.xml': strToU8(slide1),
    'ppt/slides/slide2.xml': strToU8(slide2),
    'ppt/slides/_rels/slide2.xml.rels': strToU8(`<Relationships><Relationship Id="rId2" Type="${REL}/image" Target="../media/image1.png"/><Relationship Id="rId3" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide2.xml"/></Relationships>`),
    'ppt/notesSlides/notesSlide2.xml': strToU8(notes2),
    'ppt/media/image1.png': PNG,
  });
}

describe('PowerPoint in', () => {
  it('reads the theme, the slides, the pictures and the notes', () => {
    const c = readPptx(pptx());
    expect(c.theme.colors).toMatchObject({ dk1: '#000000', lt1: '#ffffff', accent1: '#e4002b', accent2: '#0072ce' });
    expect(c.theme.majorFont).toBe('Georgia');
    expect(c.slides).toHaveLength(2);
    expect(c.slides[0].texts.map((t) => [t.role, t.lines.join('|')])).toEqual([['title', 'Q4 & beyond'], ['subtitle', 'For the board']]);
    const s2 = c.slides[1];
    expect(s2.texts.map((t) => t.role)).toEqual(['title', 'bullets']);
    expect(s2.texts[1]).toMatchObject({ lines: ['Faster', 'Simpler', 'Cheaper'], align: 'center', sizePt: 40, rect: { x: 0.1, y: 0.25, w: 0.5, h: 0.5 } });
    expect(s2.pictures).toHaveLength(1);
    expect(s2.pictures[0].src).toMatch(/^data:image\/png;base64,/);
    expect(s2.pictures[0].rect).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(s2.notes).toBe('Pause here.\nThen the numbers.');
    expect(s2.background).toBe('#101820');
    expect(() => readPptx(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/not a PowerPoint/);
  });

  it('its look becomes a theme', () => {
    const t = pptxTheme(DECK_THEMES[0], readPptx(pptx(), { pictures: false }));
    expect(t.background).toBe('#ffffff');
    expect(t.ink).toBe('#000000');
    expect(t.displayFont).toBe('serif');
    expect(t.bodyFont).toBe('sans');
    expect(nearestFont('Bahnschrift SemiCondensed', 'sans')).toBe('condensed');
    expect(nearestFont('Some Unknown Face', 'satoshi')).toBe('satoshi');
  });

  it('the whole thing becomes a deck', () => {
    const deck = deckFromPptx(readPptx(pptx()), DECK_THEMES[0]);
    expect(deck.name).toBe('Q4 & beyond');
    expect(deck.aspect).toEqual({ width: 1920, height: 1080 });
    expect(deck.slides.map((s) => s.layout)).toEqual(['title', 'image-left']);
    const s2 = deck.slides[1];
    expect(s2.notes).toContain('Pause here.');
    expect(s2.background).toBe('#101820');
    expect(s2.elements.map((e) => e.kind)).toEqual(['image', 'text', 'text']);
    const bullets = s2.elements[2];
    expect(bullets.kind === 'text' && bullets.text).toBe('Faster\nSimpler\nCheaper');
    // 40pt on a 540pt-tall slide.
    expect(bullets.kind === 'text' && bullets.size).toBeCloseTo(7.4, 1);
  });
});
