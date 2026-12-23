import Foundation
import Vision
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans","en-US"]
request.usesLanguageCorrection = false
request.minimumTextHeight = 0.003
let url = URL(fileURLWithPath: CommandLine.arguments[1])
try VNImageRequestHandler(url:url,options:[:]).perform([request])
let rows:[[String:Any]] = (request.results ?? []).compactMap { o in
    guard let t = o.topCandidates(1).first else { return nil }
    let b=o.boundingBox
    return ["text":t.string,"box":[b.minX,1-b.maxY,b.maxX,1-b.minY]]
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:rows))
