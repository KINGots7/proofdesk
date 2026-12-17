export default function Home() {
  return (
    <main style={{ maxWidth: 720, margin: "4rem auto", padding: "0 1rem" }}>
      <h1>ProofDesk</h1>
      <p>
        Review contributor proof screenshots for Web3 campaigns and flag duplicate or stolen proofs. The duplicate
        check runs in your browser (OpenCV compiled to WebAssembly plus perceptual hashes); no AI is involved.
      </p>
      <p>
        <a href="/review">Open the review demo</a> (synthetic screenshots, fake submitters).
      </p>
    </main>
  );
}
