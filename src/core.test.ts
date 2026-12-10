import { describe, expect, it } from 'vitest';
import { analyzeSources, containsTokenSequence, demoSources, extractUrls, normalizeUrl, overlap, parseSources, validateSources } from './core';

describe('corpus validation', () => {
  it('normalizes tracking-only URL variants without dropping content query parameters', () => {
    expect(normalizeUrl('https://EXAMPLE.org/a/?utm_source=x&mode=1#part')).toBe('https://example.org/a/?mode=1');
    expect(normalizeUrl('https://example.org/')).toBe('https://example.org');
    expect(normalizeUrl('https://example.org/page?next=/')).toBe('https://example.org/page?next=%2F');
    expect(normalizeUrl('https://example.org/path/')).toBe('https://example.org/path/');
  });
  it('rejects credentials, dangerous schemes, duplicate IDs and URLs', () => {
    expect(() => normalizeUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeUrl('https://user:pass@example.org')).toThrow();
    expect(() => validateSources([demoSources[0], demoSources[0]])).toThrow();
    expect(() => validateSources([demoSources[0], { ...demoSources[1], id: 'lab' }])).toThrow();
  });
  it('requires 2–20 records and real calendar dates', () => {
    expect(() => validateSources([demoSources[0]])).toThrow();
    expect(() => validateSources([demoSources[0], { ...demoSources[1], publishedAt: '2026-02-30' }])).toThrow();
    expect(() => validateSources([demoSources[0], { ...demoSources[1], content: '' }])).toThrow();
  });
  it('reads a report as a new corpus while preserving literal hostile text', () => {
    const sources = parseSources(JSON.stringify({ sources: [demoSources[0], { ...demoSources[1], title: '<img src=x onerror=alert(1)>' }] }));
    expect(sources[1].title).toContain('<img');
  });
});
describe('relationship evidence', () => {
  it('matches exact normalized witness sequences in titles without substring matches', () => {
    expect(containsTokenSequence('A REPORT: Careful Investigation found it!', 'careful investigation found')).toBe(true);
    expect(containsTokenSequence('A REPORT: Careful investigations found it!', 'careful investigation found')).toBe(false);
    expect(containsTokenSequence('A report with Xcareful investigation found', 'careful investigation found')).toBe(false);
    expect(containsTokenSequence('A short title', 'long shared evidence passage')).toBe(false);
  });
  it('keeps titles out of overlap edges and coverage while retaining content evidence', () => {
    const passage = 'The careful investigation found that every quoted source deserved a second independent';
    const left = Array.from({length: 150}, (_, i) => `alpha${i} uniqueleft${i} uncommonleft${i}`).join(' ');
    const right = Array.from({length: 150}, (_, i) => `beta${i} uniqueright${i} uncommonright${i}`).join(' ');
    const withoutTitleMatch = analyzeSources([
      {...demoSources[0], title: 'An unrelated headline', content: `${left} ${passage}`},
      {...demoSources[1], title: 'Another unrelated headline', content: `${right} ${passage}`},
    ]).edges.find(item => item.kind === 'overlap')!;
    const withTitleMatch = analyzeSources([
      {...demoSources[0], title: `Report: ${passage}`, content: `${left} ${passage}`},
      {...demoSources[1], title: 'Another unrelated headline', content: `${right} ${passage}`},
    ]).edges.find(item => item.kind === 'overlap')!;
    expect(withTitleMatch).toEqual(withoutTitleMatch);
    expect(withTitleMatch).toMatchObject({basis: 'passage', evidence: passage.toLowerCase()});
  });
  it('distinguishes declared citations from shared wording', () => {
    const report = analyzeSources(demoSources);
    expect(report.edges.filter(e => e.kind === 'citation')).toHaveLength(4);
    expect(report.groups).toHaveLength(3);
    expect(report.groups.find(g => g.members.includes('lab'))?.members).toHaveLength(4);
  });
  it('links exact canonical URLs, not substring lookalikes', () => {
    const sources = [demoSources[0], { ...demoSources[1], content: 'Read https://lab.example/report-extra for more.' }];
    expect(analyzeSources(sources).edges.filter(e => e.kind === 'citation')).toHaveLength(0);
  });
  it('extracts unique citation URLs from markdown and plain text', () => {
    expect(extractUrls('Read [this](https://example.org/a). Also https://example.org/a#part')).toEqual(['https://example.org/a']);
  });
  it('preserves balanced URL parentheses while removing prose and markdown delimiters', () => {
    const url = 'https://example.org/Function_(mathematics)';
    expect(extractUrls(`Read [this](${url}). Also ${url}.`)).toEqual([url]);
    const report = analyzeSources([
      { ...demoSources[0], url },
      { ...demoSources[1], content: `A separate source cites ${url}.` },
    ]);
    expect(report.edges.find(edge => edge.kind === 'citation')?.evidence).toBe(url);
  });
  it('trims a long run of trailing delimiters without losing balanced URL characters', () => {
    const url = 'https://example.org/Function_(mathematics)';
    expect(extractUrls(url + ')'.repeat(50000) + '.')).toEqual([url]);
  });
  it('finds a syndicated excerpt inside a longer source', () => {
    const excerpt = 'Participants completed fewer repeated searches when the assistant linked each answer to the original paragraph.';
    expect(overlap(demoSources[0].content, excerpt).score).toBe(1);
    expect(overlap(demoSources[0].content, demoSources[5].content).score).toBe(0);
  });
  it('finds an exact 12-word passage in long unrelated articles independently of the ratio threshold', () => {
    const passage = 'The careful investigation found that every quoted source deserved a second independent';
    const left = Array.from({length: 150}, (_, i) => `alpha${i} uniqueleft${i} uncommonleft${i}`).join(' ');
    const right = Array.from({length: 150}, (_, i) => `beta${i} uniqueright${i} uncommonright${i}`).join(' ');
    const sources = [{...demoSources[0], content:`${left} ${passage}`}, {...demoSources[1], content:`${right} ${passage}`}];
    for (const threshold of [0.1, 0.55, 1]) {
      const report = analyzeSources(sources, threshold);
      const edge = report.edges.find(e => e.kind === 'overlap');
      expect(edge).toMatchObject({basis:'passage', evidence:passage.toLowerCase()});
      expect(edge!.score).toBeLessThan(0.1);
      expect(report.groups).toHaveLength(1);
    }
    const noPassage=analyzeSources([{...sources[0],content:left},{...sources[1],content:right}]);
    expect(noPassage.edges.filter(e=>e.kind==='overlap')).toHaveLength(0);
    const onlyEleven=passage.split(' ').slice(0,11).join(' ');
    expect(analyzeSources([{...sources[0],content:`${left} ${onlyEleven}`},{...sources[1],content:`${right} ${onlyEleven}`}]).edges.filter(e=>e.kind==='overlap')).toHaveLength(0);
  });
  it('shows how shared five-word phrases cover a short and a long source', () => {
    const passage = 'The careful investigation found that every quoted source deserved a second independent';
    const longText = Array.from({length:150},(_,i)=>`alpha${i} uniqueleft${i} uncommonleft${i}`).join(' ');
    const edge = analyzeSources([
      {...demoSources[0],content:`${longText} ${passage}`},
      {...demoSources[1],content:passage},
    ]).edges.find(item=>item.kind==='overlap')!;
    expect(edge.score).toBe(1);
    expect(edge.phraseCoverage).toMatchObject({shared:8});
    expect(edge.phraseCoverage!.fromTotal).toBeGreaterThan(edge.phraseCoverage!.shared);
    expect(edge.phraseCoverage!.toTotal).toBe(edge.phraseCoverage!.shared);
  });
  it('groups a short news item sharing a 15-word sentence despite low containment', () => {
    const passage = 'The researchers published a detailed report after carefully checking all results with three independent reviewers';
    const article=Array.from({length:80},(_,i)=>`alpha${i} uniqueleft${i}`).join(' ');
    const story=Array.from({length:50},(_,i)=>`beta${i} uniqueright${i}`).join(' ');
    const report=analyzeSources([{...demoSources[0],content:`${article} ${passage}`},{...demoSources[1],content:`${story} ${passage}`}]);
    expect(report.edges.find(e=>e.kind==='overlap')).toMatchObject({basis:'passage',evidence:passage.toLowerCase().split(' ').slice(0,12).join(' ')});
    expect(report.groups).toHaveLength(1);
  });
  it('does not group sources merely because they cite each other', () => {
    const report = analyzeSources([demoSources[0], demoSources[4]]);
    expect(report.edges[0].kind).toBe('citation'); expect(report.groups).toHaveLength(2);
  });
  it('expresses missing dates and ties without claiming an origin', () => {
    const inputs = [{ ...demoSources[0], publishedAt: '2026-10-03' }, { ...demoSources[1], publishedAt: '2026-10-03' }];
    expect(analyzeSources(inputs).groups[0].earliestCandidate).toBeNull();
    const undated = inputs.map(({ publishedAt: _, ...source }) => source);
    expect(analyzeSources(undated).groups[0].dateNote).toContain('No dates');
    expect(analyzeSources(demoSources).groups[0].dateNote).toContain('undated');
  });
  it('rejects threshold values outside its contract', () => {
    for (const threshold of [NaN, 0, 1.1]) expect(() => analyzeSources(demoSources, threshold)).toThrow();
  });
});
