#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <deb-dir> <output-dir>" >&2
  exit 1
fi

deb_dir="$1"
out_dir="$2"
dist="${APT_DIST:-stable}"
component="main"
arch="amd64"

shopt -s nullglob
debs=("$deb_dir"/*.deb)
if [ "${#debs[@]}" -eq 0 ]; then
  echo "No .deb packages found in $deb_dir" >&2
  exit 1
fi

rm -rf "$out_dir/dists" "$out_dir/pool"
mkdir -p "$out_dir"

for deb in "${debs[@]}"; do
  pkg="$(dpkg-deb -f "$deb" Package)"
  ver="$(dpkg-deb -f "$deb" Version)"
  deb_arch="$(dpkg-deb -f "$deb" Architecture)"
  if [ "$deb_arch" != "$arch" ]; then
    echo "Skipping unsupported architecture $deb_arch: $deb" >&2
    continue
  fi
  pool_rel="pool/${component}/${pkg:0:1}/${pkg}/${pkg}_${ver}_${deb_arch}.deb"
  install -Dm644 "$deb" "$out_dir/$pool_rel"
done

packages_dir="$out_dir/dists/$dist/$component/binary-$arch"
mkdir -p "$packages_dir"
( cd "$out_dir" && dpkg-scanpackages --multiversion pool ) > "$packages_dir/Packages"
gzip -9 -c "$packages_dir/Packages" > "$packages_dir/Packages.gz"

release_dir="$out_dir/dists/$dist"
{
  echo "Origin: WriteFreely Studio"
  echo "Label: WriteFreely Studio"
  echo "Suite: $dist"
  echo "Codename: $dist"
  echo "Architectures: $arch"
  echo "Components: $component"
  echo "Description: Official WriteFreely Studio APT repository"
  echo "Date: $(LC_ALL=C date -Ru)"
  echo "SHA256:"
  for rel in "$component/binary-$arch/Packages" "$component/binary-$arch/Packages.gz"; do
    sha="$(sha256sum "$release_dir/$rel" | awk '{print $1}')"
    size="$(stat -c%s "$release_dir/$rel")"
    printf " %s %s %s\n" "$sha" "$size" "$rel"
  done
} > "$release_dir/Release"

key_id="$(gpg --batch --list-secret-keys --with-colons | awk -F: '$1 == "sec" { print $5; exit }')"
if [ -z "$key_id" ]; then
  echo "No GPG secret key available for signing" >&2
  exit 1
fi

gpg --batch --yes --pinentry-mode loopback --local-user "$key_id" \
  --clearsign -o "$release_dir/InRelease" "$release_dir/Release"
gpg --batch --yes --pinentry-mode loopback --local-user "$key_id" \
  --armor --detach-sign -o "$release_dir/Release.gpg" "$release_dir/Release"
gpg --batch --yes --armor --export "$key_id" > "$out_dir/pubkey.asc"
