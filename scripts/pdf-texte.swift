// Extrait le texte de PDF (PDFKit, intégré à macOS). Usage : swift pdf-texte.swift fichier.pdf ...
// Sortie : pour chaque fichier, une ligne "### <chemin>" puis son texte. Lecture seule.
import Foundation
import PDFKit

for path in CommandLine.arguments.dropFirst() {
    print("### \(path)")
    if let doc = PDFDocument(url: URL(fileURLWithPath: path)), let text = doc.string {
        print(text)
    } else {
        print("(illisible)")
    }
}
