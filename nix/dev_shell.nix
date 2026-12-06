{ pkgs }:

pkgs.mkShell {
  buildInputs = [
    pkgs.nodejs_24
  ];
}
